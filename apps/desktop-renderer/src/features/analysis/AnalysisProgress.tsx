import React, { useEffect, useMemo, useRef, useState } from "react";
import "./analysis-progress.css";
import { SimulationVisual } from "./SimulationVisual";
import { InfinityLoader } from "../common/InfinityLoader";
import { mediaUrl } from "../../web-helpers";
import { Icon } from "../common/Icon";
import { LicenseStatus, isLicenseRequiredError, stripLicensePrefix } from "../../lib/license";
import { confidenceBand, resolveVerdict } from "../../lib/verdict";
import type { SettingsSection } from "../settings/Settings";
import { notify } from "../../lib/toast";

const pipelineStages = [
  { id: "parse", label: "Understanding your idea", detail: "Turning your description into a structured brief" },
  { id: "evidence", label: "Searching for what already exists", detail: "Similar products, patents and prior work" },
  { id: "technical", label: "Checking whether it can be built", detail: "Physics, components and manufacturing limits" },
  { id: "novelty", label: "Comparing against existing work", detail: "How different your idea is from what we found" },
  { id: "modelling", label: "Running numerical tests", detail: "Thousands of calculated trials against your targets, plus real compound data" },
  { id: "realworld", label: "Real-world simulations", detail: "Molecular docking, circuit simulation, physics/units check, real databases" },
  { id: "scoring", label: "Scoring the idea", detail: "Feasibility, complexity, cost and assumptions" },
  { id: "review", label: "Critical review", detail: "A sceptical reviewer attacks the result; an adjudicator rules" },
  { id: "prototype", label: "Planning a first prototype", detail: "Steps, parts and what to test first" },
  { id: "cad", label: "Drafting a simple 3D model", detail: "A starting shape you can export" },
  { id: "simulation", label: "Exploring scenarios", detail: "AI-assisted what-if checks on the design" },
];

const simulationStages = [
  { id: "simulation", label: "Exploring scenarios", detail: "AI-assisted what-if checks on the design" },
];

const STAGE_STATE_LABEL: Record<string, string> = {
  pending: "Waiting",
  running: "In progress",
  completed: "Done",
  failed: "Failed",
  cancelled: "Stopped",
  skipped: "Skipped",
};

const formatElapsed = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes} min ${String(seconds).padStart(2, "0")} s` : `${seconds} s`;
};

// Raw provider errors are kept behind "Show activity"; this is what to do next.
const explainFailure = (message: string | null) => {
  const text = (message ?? "").toLowerCase();
  if (/401|unauthori|invalid api key|incorrect api key|authentication/.test(text)) {
    return "Your AI provider rejected the sign-in or API key. Check the connection in Settings, then try again.";
  }
  if (/429|rate limit|quota|insufficient|billing|credit/.test(text)) {
    return "Your AI provider says the usage limit or credit has run out. Check your plan with the provider, then try again.";
  }
  if (/econnrefused|enotfound|network|fetch failed|timed? ?out|socket|offline/.test(text)) {
    return "The AI could not be reached. Check your internet connection (or that your local AI is running), then try again.";
  }
  if (/did not return a usable/.test(text)) {
    return "The AI answered, but not in a form the app could use, so no verdict was produced. This is more common with small local models. Try again, or connect a stronger model. This run was not counted against your free analyses.";
  }
  if (/codex/.test(text) && /not (installed|found|signed|logged)/.test(text)) {
    return "The ChatGPT connection is not ready. Open Settings and sign in again.";
  }
  return "Something went wrong part-way through. Your idea is safe — try again, and if it keeps failing check the AI connection in Settings.";
};

type StageState = "pending" | "running" | "completed" | "failed" | "cancelled" | "skipped";

type AnalysisProgressProps = {
  projectId: string;
  projectName?: string;
  forceReparse?: boolean;
  mode?: "analysis" | "simulation";
  /** Show a run that is already in progress instead of starting a new one. */
  attachJobId?: string;
  license?: LicenseStatus | null;
  onBack: () => void;
  onComplete: () => void;
  onViewResult?: () => void;
  onEditIdea?: () => void;
  onOpenSettings?: (section?: SettingsSection) => void;
};

type StatusPayload = {
  jobId: string;
  projectId: string;
  jobStatus: string;
  stages: Record<string, string>;
  log?: {
    timestamp: string;
    stage: string;
    status: string;
    message: string;
  };
};

type LogEntry = {
  timestamp: string;
  stage: string;
  status: string;
  message: string;
};

const buildInitialStages = (
  stages: { id: string }[] = pipelineStages
): Record<string, StageState> => {
  return stages.reduce<Record<string, StageState>>((acc, stage) => {
    acc[stage.id] = "pending";
    return acc;
  }, {});
};

const normalizeStages = (stages: Record<string, string>, stageList: { id: string }[]) => {
  const next = buildInitialStages(stageList);
  Object.entries(stages).forEach(([stageId, status]) => {
    if (stageId in next) {
      next[stageId] = status as StageState;
    }
  });
  return next;
};

const formatLog = (entry: LogEntry) => {
  const time = new Date(entry.timestamp).toLocaleTimeString();
  return `${time} - ${entry.message}`;
};

export const AnalysisProgress = ({
  projectId,
  projectName,
  forceReparse = false,
  mode = "analysis",
  attachJobId,
  license,
  onBack,
  onComplete,
  onViewResult,
  onEditIdea,
  onOpenSettings,
}: AnalysisProgressProps) => {
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [activityOpen, setActivityOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const activeStages = useMemo(
    () => (mode === "simulation" ? simulationStages : pipelineStages),
    [mode]
  );
  const [jobStatus, setJobStatus] = useState("queued");
  const [jobId, setJobId] = useState<string | null>(null);
  const [stageStates, setStageStates] = useState<Record<string, StageState>>(() =>
    buildInitialStages(activeStages)
  );
  const [runNonce, setRunNonce] = useState(0);
  const [logEntries, setLogEntries] = useState<LogEntry[]>([]);
  const logLines = useMemo(() => logEntries.map(formatLog), [logEntries]);
  const simulationFeed = useMemo(
    () => logEntries.filter((entry) => entry.stage === "simulation"),
    [logEntries]
  );
  const [error, setError] = useState<string | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [images, setImages] = useState<
    { id: string; src: string; label: string }[]
  >([]);
  const [blueprint, setBlueprint] = useState<
    { id: string; src: string; label: string } | null
  >(null);
  const [cadPreview, setCadPreview] = useState<
    { id: string; src: string; label: string } | null
  >(null);
  const [infographic, setInfographic] = useState<
    { id: string; src: string; label: string } | null
  >(null);
  const [activeImageId, setActiveImageId] = useState<string | null>(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [report, setReport] = useState<
    {
      projectId: string;
      jobId: string;
      payload: {
        prototypePlan: string[];
        scorecard?: {
          overall: number;
        };
        summary?: string;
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
          buildPlan?: string[];
          validationPlan?: string[];
          parameterSweep?: string[];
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
      };
    } | null
  >(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [blueprintGenerating, setBlueprintGenerating] = useState(false);
  const [previewGenerating, setPreviewGenerating] = useState(false);
  const [infographicGenerating, setInfographicGenerating] = useState(false);
  const [prototypePackRunning, setPrototypePackRunning] = useState(false);
  const [exportingBom, setExportingBom] = useState(false);
  const [generatingBuildPlan, setGeneratingBuildPlan] = useState(false);
  const [stlExporting, setStlExporting] = useState(false);
  const [openScadStatus, setOpenScadStatus] = useState<
    { available: boolean; version?: string; error?: string } | null
  >(null);
  const [forceOpenScad, setForceOpenScad] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return window.localStorage.getItem("feasibilityai.forceOpenScad") === "true";
  });
  const [mockMode, setMockMode] = useState(false);
  const [executiveMode, setExecutiveMode] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return true;
    }
    return window.localStorage.getItem("feasibilityai.execMode") !== "false";
  });
  const [hudMode, setHudMode] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return window.localStorage.getItem("feasibilityai.execHud") === "true";
  });
  const [showSimDetail, setShowSimDetail] = useState(false);
  const [showVisual, setShowVisual] = useState(false);
  const [missionOpen, setMissionOpen] = useState(false);
  const [missionNarrating, setMissionNarrating] = useState(false);
  const [missionVoiceStyle, setMissionVoiceStyle] = useState<"jarvis" | "neutral" | "fast">(
    "jarvis"
  );
  const hasCompletedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const jobIdRef = useRef<string | null>(null);
  const completedPollsRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const buildPlan =
    report?.payload.buildPlan ?? report?.payload.simulation?.buildPlan;
  const buildTimeline = report?.payload.buildTimeline ?? [];
  const buildBudget = report?.payload.buildBudget;
  const complianceChecklist = report?.payload.complianceChecklist ?? [];
  const riskBurndown = report?.payload.riskBurndown ?? [];
  const supplierScout = report?.payload.supplierScout ?? [];
  const budgetCurrency = buildBudget?.currency ?? "USD";
  const formatBudget = (value?: number) =>
    typeof value === "number"
      ? `${budgetCurrency} ${Math.round(value).toLocaleString()}`
      : "--";
  const listLimit = executiveMode ? 3 : undefined;
  const completedCount = activeStages.filter(
    (s) => stageStates[s.id] === "completed" || stageStates[s.id] === "failed" || stageStates[s.id] === "skipped"
  ).length;
  const summarizeText = (text: string, maxSentences = 2) => {
    const parts = text.split(". ").filter(Boolean);
    if (parts.length <= maxSentences) {
      return text;
    }
    const shortened = parts.slice(0, maxSentences).join(". ");
    return shortened.endsWith(".") ? shortened : `${shortened}.`;
  };
  const buildMissionNarration = () => {
    const lastLog = logEntries[logEntries.length - 1]?.message;
    const focus = simulationTelemetry.focus ?? "core feasibility checks";
    const viability =
      simulationTelemetry.bestViability !== null
        ? `${simulationTelemetry.bestViability} percent`
        : "pending";
    return [
      "Mission control briefing.",
      `Run status ${jobStatus}.`,
      `Current stage ${hudStageLabel}.`,
      `OpenAI link ${openAiStatusLabel}.`,
      `Simulation focus ${focus}.`,
      `Best viability ${viability}.`,
      lastLog ? `Latest log: ${summarizeText(lastLog, 1)}` : "",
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

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    window.localStorage.setItem(
      "feasibilityai.execMode",
      executiveMode ? "true" : "false"
    );
  }, [executiveMode]);

  useEffect(() => {
    window.localStorage.setItem(
      "feasibilityai.execHud",
      hudMode ? "true" : "false"
    );
  }, [hudMode]);

  useEffect(() => {
    return () => {
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadConfig = async () => {
      if (!window.feasibility?.getConfig) {
        return;
      }
      try {
        const config = await window.feasibility.getConfig();
        if (!cancelled) {
          setMockMode(Boolean(config.useMockAgents));
        }
      } catch {
        if (!cancelled) {
          setMockMode(false);
        }
      }
    };
    loadConfig();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let unsubscribe: (() => void) | null = null;

    const startRun = async () => {
      hasCompletedRef.current = false;
      jobIdRef.current = null;
      completedPollsRef.current = 0;
      setJobId(null);
      setError(null);
      setRecordError(null);
      setCanceling(false);
      setImages([]);
      setBlueprint(null);
      setCadPreview(null);
      setInfographic(null);
      setActiveImageId(null);
      setImageLoading(false);
      setReport(null);
      setReportLoading(false);
      setReportError(null);
      setOpenScadStatus(null);
      setStageStates(buildInitialStages(activeStages));
      setLogEntries([]);
      setStartedAt(Date.now());
      setJobStatus("queued");
      const api = window.feasibility;
      const canStart =
        mode === "simulation"
          ? api?.runSimulation && api.onAnalysisStatus
          : api?.startAnalysis && api.onAnalysisStatus;
      if (!api || !canStart) {
        setError("Analysis API unavailable.");
        return;
      }

      try {
        unsubscribe = api.onAnalysisStatus((payload) => {
          const data = payload as StatusPayload;
          if (!data || !data.stages) {
            return;
          }
          if (jobIdRef.current && data.jobId !== jobIdRef.current) {
            return;
          }
          if (!jobIdRef.current) {
            jobIdRef.current = data.jobId;
            setJobId(data.jobId);
          }
          setJobStatus(data.jobStatus);
          setStageStates(normalizeStages(data.stages, activeStages));
          const nextLog = data.log;
          if (nextLog) {
            setLogEntries((prev) => [...prev, nextLog]);
          }
          if (data.jobStatus === "cancelled") {
            setCanceling(false);
          }
          if (!hasCompletedRef.current && data.jobStatus === "completed") {
            hasCompletedRef.current = true;
            onCompleteRef.current();
          }
        });

        // Re-opening a run that is still going must not start a second one.
        const attached = attachJobId && runNonce === 0 ? await api.getJob?.(attachJobId) : null;
        const job = attached
          ? attached
          : mode === "simulation"
            ? await api.runSimulation({ projectId })
            : await api.startAnalysis({
                projectId,
                forceReparse,
              });
        if (attached?.startedAt) {
          setStartedAt(new Date(attached.startedAt).getTime());
        }
        jobIdRef.current = job.id;
        setJobId(job.id);
        setJobStatus(job.status);
        setStageStates(normalizeStages(job.stages, activeStages));
        setLogEntries(job.logs as LogEntry[]);
      } catch (err) {
        if (err instanceof Error) {
          setError(err.message);
        } else {
          setError("Unable to start analysis.");
        }
      }
    };

    startRun();

    return () => {
      unsubscribe?.();
    };
  }, [projectId, forceReparse, mode, activeStages, runNonce, attachJobId]);

  const isActive = jobStatus === "running" || jobStatus === "queued";
  useEffect(() => {
    if (!isActive) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isActive]);

  // The browser adapter can miss the one-shot IPC status event while the
  // analysis runs. Re-read the job so the progress screen never appears stuck.
  useEffect(() => {
    if (!jobId || !window.feasibility?.getJob || ["completed", "failed", "cancelled"].includes(jobStatus)) {
      return undefined;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const job = await window.feasibility?.getJob(jobId);
        if (cancelled || !job) return;
        setJobStatus(job.status);
        if (job.stages) setStageStates(normalizeStages(job.stages, activeStages));
        if (job.logs) setLogEntries(job.logs as LogEntry[]);
        if (job.status === "completed" && !hasCompletedRef.current) {
          hasCompletedRef.current = true;
          onCompleteRef.current();
        }
      } catch {
        // Keep the visible run state; a later poll can recover.
      }
    };
    const timer = window.setInterval(() => void poll(), 1500);
    void poll();
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [jobId, jobStatus, activeStages]);

  useEffect(() => {
    const api = window.feasibility;
    if (!jobId || !api?.listReportMedia) {
      return undefined;
    }

    let cancelled = false;
    let timer: number | undefined;

    const pollMedia = async () => {
      if (cancelled) {
        return;
      }
      if (!jobId) {
        return;
      }

      if (images.length === 0) {
        setImageLoading(true);
      }
      let blueprintItem = blueprint;
      let previewItem = cadPreview;
      let infographicItem = infographic;
      try {
        const media = await api.listReportMedia(jobId);
        const imageItems = media
          .filter((item) => item.kind === "image")
          .map((item) => {
            return {
              id: item.id,
              label: item.label,
              src: mediaUrl(item.filePath),
            };
          });
        blueprintItem =
          imageItems.find((item) => /blueprint/i.test(item.label)) ?? null;
        previewItem =
          imageItems.find((item) => /3d preview/i.test(item.label)) ?? null;
        infographicItem =
          imageItems.find((item) => /simulation infographic/i.test(item.label)) ?? null;
        const filteredImages = imageItems.filter(
          (item) =>
            !/blueprint/i.test(item.label) &&
            !/3d preview/i.test(item.label) &&
            !/simulation infographic/i.test(item.label)
        );
        if (imageItems.length > 0) {
          setImages(filteredImages);
          setBlueprint(blueprintItem);
          setCadPreview(previewItem);
          setInfographic(infographicItem);
          setActiveImageId((current) =>
            current && filteredImages.some((img) => img.id === current)
              ? current
              : filteredImages[0]?.id ?? null
          );
          setImageLoading(false);
          return;
        }
      } catch {
        // ignore polling errors
      }

      const previewRequired = openScadStatus?.available ?? false;
      const needsArtifacts =
        !blueprintItem ||
        (previewRequired && !previewItem) ||
        !infographicItem;

      if (jobStatus === "running") {
        timer = window.setTimeout(pollMedia, 3000);
      } else if (jobStatus === "completed" && needsArtifacts) {
        completedPollsRef.current += 1;
        if (completedPollsRef.current <= 5) {
          timer = window.setTimeout(pollMedia, 2500);
        } else {
          setImageLoading(false);
        }
      } else {
        setImageLoading(false);
      }
    };

    const shouldPoll =
      (jobStatus === "running" &&
        (stageStates.simulation === "running" || stageStates.simulation === "completed")) ||
      (jobStatus === "completed" &&
        (blueprint === null || cadPreview === null || infographic === null));

    if (shouldPoll) {
      pollMedia();
    } else {
      setImageLoading(false);
    }

    return () => {
      cancelled = true;
      if (timer) {
        window.clearTimeout(timer);
      }
    };
  }, [
    jobId,
    jobStatus,
    stageStates.simulation,
    images.length,
    blueprint,
    cadPreview,
    openScadStatus,
    infographic,
  ]);

  useEffect(() => {
    const api = window.feasibility;
    if (!jobId || !api?.getReportByJob) {
      return;
    }
    if (jobStatus !== "completed") {
      return;
    }

    let cancelled = false;
    const loadReport = async () => {
      setReportLoading(true);
      try {
        const data = await api.getReportByJob(jobId);
        if (!cancelled) {
          setReport(data);
          setReportError(null);
        }
      } catch {
        if (!cancelled) {
          setReportError("Unable to load report details.");
        }
      } finally {
        if (!cancelled) {
          setReportLoading(false);
        }
      }
    };
    loadReport();
    return () => {
      cancelled = true;
    };
  }, [jobId, jobStatus]);

  useEffect(() => {
    let cancelled = false;
    const loadOpenScad = async () => {
      if (!window.feasibility?.getOpenScadStatus) {
        return;
      }
      try {
        const status = await window.feasibility.getOpenScadStatus();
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
      "feasibilityai.forceOpenScad",
      forceOpenScad ? "true" : "false"
    );
  }, [forceOpenScad]);

  const handleGenerateBlueprint = async () => {
    if (!jobId || !window.feasibility?.generateBlueprint) {
      setRecordError("Blueprint API unavailable.");
      return;
    }
    setBlueprintGenerating(true);
    try {
      const record = await window.feasibility.generateBlueprint({
        projectId,
        jobId,
      });
      setBlueprint({
        id: record.id,
        label: record.label,
        src: mediaUrl(record.filePath),
      });
    } catch {
      setRecordError("Unable to generate blueprint.");
    } finally {
      setBlueprintGenerating(false);
    }
  };

  const handleGeneratePreview = async () => {
    if (!jobId || !window.feasibility?.generateCadPreview) {
      setRecordError("3D preview API unavailable.");
      return;
    }
    setPreviewGenerating(true);
    try {
      const record = await window.feasibility.generateCadPreview({
        projectId,
        jobId,
      });
      setCadPreview({
        id: record.id,
        label: record.label,
        src: mediaUrl(record.filePath),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate 3D preview.";
      setRecordError(message);
    } finally {
      setPreviewGenerating(false);
    }
  };

  const handleGenerateInfographic = async () => {
    if (!jobId || !window.feasibility?.generateSimulationInfographic) {
      setRecordError("Simulation infographic API unavailable.");
      return;
    }
    setInfographicGenerating(true);
    try {
      const record = await window.feasibility.generateSimulationInfographic({
        projectId,
        jobId,
      });
      setInfographic({
        id: record.id,
        label: record.label,
        src: mediaUrl(record.filePath),
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate infographic.";
      setRecordError(message);
    } finally {
      setInfographicGenerating(false);
    }
  };

  const handlePrototypePack = async () => {
    if (!jobId) {
      setRecordError("Prototype pack unavailable.");
      return;
    }
    setPrototypePackRunning(true);
    setRecordError(null);
    try {
      await handleGenerateBlueprint();
      if (openScadStatus?.available) {
        await handleGeneratePreview();
      }
      await handleExportStl();
      await handleGenerateInfographic();
      setRecordError("Prototype pack generated.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Prototype pack generation failed.";
      setRecordError(message);
    } finally {
      setPrototypePackRunning(false);
    }
  };

  const handleExportBom = async (format: "csv" | "json") => {
    if (!jobId || !window.feasibility?.exportSimulationBom) {
      setRecordError("BOM export API unavailable.");
      return;
    }
    setExportingBom(true);
    setRecordError(null);
    try {
      const path = await window.feasibility.exportSimulationBom({
        projectId,
        jobId,
        format,
      });
      setRecordError(`BOM exported: ${path}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to export BOM.";
      setRecordError(message);
    } finally {
      setExportingBom(false);
    }
  };

  const handleGenerateBuildPlan = async () => {
    if (!jobId || !window.feasibility?.generateBuildPlan) {
      setRecordError("Build plan API unavailable.");
      return;
    }
    setGeneratingBuildPlan(true);
    setRecordError(null);
    try {
      await window.feasibility.generateBuildPlan({ projectId, jobId });
      setReportLoading(true);
      const latest = await window.feasibility.getReportByJob(jobId);
      setReport(latest);
      setReportLoading(false);
      setRecordError("Build roadmap generated.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to generate build plan.";
      setRecordError(message);
    } finally {
      setGeneratingBuildPlan(false);
    }
  };

  const handleExportStl = async () => {
    if (!jobId || !window.feasibility?.exportPrototypeStl) {
      setRecordError("STL export API unavailable.");
      return;
    }
    setStlExporting(true);
    try {
      const result = await window.feasibility.exportPrototypeStl({
        projectId,
        jobId,
        forceOpenScad,
      });
      const message = result.scadPath
        ? `STL saved to: ${result.stlPath}. SCAD saved to: ${result.scadPath}`
        : `STL saved to: ${result.stlPath}`;
      setRecordError(message);
    } catch {
      setRecordError("Unable to export STL.");
    } finally {
      setStlExporting(false);
    }
  };

  const statusLabel = useMemo(() => {
    if (jobStatus === "completed") {
      return "Completed";
    }
    if (jobStatus === "cancelled") {
      return "Cancelled";
    }
    if (jobStatus === "failed") {
      return "Failed";
    }
    const running = Object.entries(stageStates).find(([, status]) => status === "running");
    if (!running) {
      return "Queued";
    }
    const stage = activeStages.find((item) => item.id === running[0]);
    return stage ? `${stage.label} in progress` : "In progress";
  }, [jobStatus, stageStates, activeStages]);

  const hudStageLabel = useMemo(() => {
    const running = Object.entries(stageStates).find(([, status]) => status === "running");
    if (!running) {
      return jobStatus === "completed" ? "Complete" : "Standby";
    }
    const stage = activeStages.find((item) => item.id === running[0]);
    return stage?.label ?? "In progress";
  }, [jobStatus, stageStates, activeStages]);

  const simulationFeedItems = useMemo(
    () => simulationFeed.slice(executiveMode ? -6 : -14),
    [simulationFeed, executiveMode]
  );

  const simulationTelemetry = useMemo(() => {
    const attemptMessages = simulationFeed
      .map((entry) => entry.message)
      .filter((message) => message.includes("Attempt") && message.includes("viability"));
    const attempts = attemptMessages.length;
    const viabilityValues = attemptMessages
      .map((message) => {
        const match = message.match(/viability\s+(\d+)/i);
        return match ? Number(match[1]) : null;
      })
      .filter((value): value is number => typeof value === "number" && !Number.isNaN(value));
    const bestViability = viabilityValues.length > 0 ? Math.max(...viabilityValues) : null;
    const focusMessage = [...simulationFeed]
      .reverse()
      .find((entry) => entry.message.startsWith("Simulation testing"));
    const focus = focusMessage?.message.replace(/^Simulation testing\s*/i, "") ?? null;
    return {
      attempts,
      bestViability,
      focus,
      status: jobStatus.toUpperCase(),
    };
  }, [simulationFeed, jobStatus]);

  const openAiStatus = useMemo(() => {
    const marker = [...logEntries]
      .reverse()
      .find((entry) => entry.message.toLowerCase().includes("openai connectivity"));
    if (!marker) {
      const hasSuccess = logEntries.some((entry) =>
        /analysis complete|analysis generated|assessment complete|scorecard generated|feasibility analysis complete/i.test(entry.message)
      );
      return hasSuccess ? "online" : "unknown";
    }
    return marker.message.toLowerCase().includes("ok") ? "online" : "offline";
  }, [logEntries]);

  const openAiStatusLabel =
    openAiStatus === "online" ? "Online" : openAiStatus === "offline" ? "Offline" : "Unknown";
  const hudAlerts = [
    jobStatus === "failed" ? "Run failed" : null,
    openAiStatus === "offline" ? "OpenAI offline" : null,
    mockMode ? "Mock mode" : null,
    simulationTelemetry.bestViability !== null && simulationTelemetry.bestViability < 60
      ? "Low viability"
      : null,
  ].filter((item): item is string => Boolean(item));

  const handleCancel = async () => {
    if (!jobIdRef.current || !window.feasibility?.cancelAnalysis) {
      setError("Cancel API unavailable.");
      return;
    }
    setCanceling(true);
    try {
      await window.feasibility.cancelAnalysis(jobIdRef.current);
    } catch {
      setCanceling(false);
      setError("Unable to cancel analysis.");
    }
  };

  const handleResumeSimulation = () => {
    if (mode !== "simulation") {
      return;
    }
    setRunNonce((prev) => prev + 1);
  };

  const recordTimelapse = async () => {
    if (!canvasRef.current) {
      setRecordError("Simulation canvas not ready.");
      return;
    }
    if (!jobIdRef.current) {
      setRecordError("Run not ready yet.");
      return;
    }
    if (!window.feasibility?.saveReportVideo) {
      setRecordError("Media API unavailable.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setRecordError("MediaRecorder not available.");
      return;
    }

    setRecordError(null);
    setRecording(true);
    try {
      const stream = canvasRef.current.captureStream(30);
      const chunks: Blob[] = [];
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });

      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.start(200);
      await new Promise((resolve) => setTimeout(resolve, 6000));
      recorder.stop();
      await stopped;

      const blob = new Blob(chunks, { type: recorder.mimeType || "video/webm" });
      const data = await blob.arrayBuffer();
      await window.feasibility.saveReportVideo({
        projectId,
        jobId: jobIdRef.current,
        label: "Simulation timelapse",
        mime: blob.type,
        data,
      });

      setRecordError("Timelapse saved to report media.");
    } catch {
      setRecordError("Unable to record timelapse.");
    } finally {
      setRecording(false);
    }
  };

  const failedLog = [...logEntries].reverse().find((entry) => entry.status === "failed");
  const runningStage = activeStages.find((stage) => stageStates[stage.id] === "running");
  const latestForRunning = runningStage
    ? [...logEntries].reverse().find((entry) => entry.stage === runningStage.id && entry.message)
    : undefined;
  const licenceBlocked = isLicenseRequiredError(error);
  const failed = jobStatus === "failed" || (Boolean(error) && !licenceBlocked && jobStatus !== "cancelled" && jobStatus !== "completed" && jobStatus !== "running");
  const cancelled = jobStatus === "cancelled";
  const done = jobStatus === "completed";
  const percent = Math.round((completedCount / activeStages.length) * 100);
  const reportPayload = report?.payload as
    | (NonNullable<typeof report>["payload"] & {
        decision?: { verdict?: string; confidence?: number };
        evidence?: { count?: number };
      })
    | undefined;
  const verdict = resolveVerdict(reportPayload?.decision?.verdict, reportPayload?.scorecard?.overall);
  const band = confidenceBand(reportPayload?.decision?.confidence);
  const heading =
    mode === "simulation"
      ? done
        ? "Scenario run finished"
        : "Exploring scenarios"
      : done
        ? "Analysis finished"
        : cancelled
          ? "Analysis stopped"
          : failed
            ? "The analysis could not finish"
            : licenceBlocked
              ? "Free analyses used up"
              : "Analysing your idea";

  return (
    <section className="progress run">
      <header className="page-head">
        <div>
          <h1>{heading}</h1>
          <p>
            {projectName ? `${projectName}` : "Your idea"}
            {mockMode && " · Demo mode (sample results)"}
          </p>
        </div>
        <div className="run__head-actions">
          {jobStatus === "running" && (
            <button type="button" className="btn btn--ghost" onClick={handleCancel} disabled={canceling}>
              <Icon name="x" size={15} />
              {canceling ? "Stopping…" : "Stop analysis"}
            </button>
          )}
          {!isActive && (
            <button type="button" className="btn btn--ghost" onClick={onBack}>
              <Icon name="arrowLeft" size={15} />
              Back
            </button>
          )}
        </div>
      </header>

      {licenceBlocked && (
        <div className="run__outcome run__outcome--hold">
          <Icon name="key" size={22} />
          <div>
            <strong>{stripLicensePrefix(error ?? "")}</strong>
            <p>
              {license
                ? `You have used ${license.freeAnalysesUsed} of ${license.freeAnalysesLimit} free analyses. `
                : ""}
              Demo mode stays unlimited.
            </p>
            <div className="run__outcome-actions">
              <button type="button" className="btn btn--primary" onClick={() => onOpenSettings?.("licence")}>
                See licence options
              </button>
              <button type="button" className="btn btn--ghost" onClick={onBack}>
                Back to idea
              </button>
            </div>
          </div>
        </div>
      )}

      {failed && (
        <div className="run__outcome run__outcome--bad" role="alert">
          <Icon name="alert" size={22} />
          <div>
            <strong>{explainFailure(failedLog?.message ?? error)}</strong>
            {(failedLog?.message || error) && (
              <p className="run__raw">Details: {failedLog?.message ?? error}</p>
            )}
            <div className="run__outcome-actions">
              <button type="button" className="btn btn--primary" onClick={() => setRunNonce((value) => value + 1)}>
                Try again
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => onOpenSettings?.("ai")}>
                Check AI connection
              </button>
              {onEditIdea && (
                <button type="button" className="btn btn--ghost" onClick={onEditIdea}>
                  Edit idea
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {cancelled && (
        <div className="run__outcome">
          <Icon name="stop" size={22} />
          <div>
            <strong>You stopped this analysis.</strong>
            <p>Nothing was lost. Earlier results for this idea are still available.</p>
            <div className="run__outcome-actions">
              <button type="button" className="btn btn--primary" onClick={() => setRunNonce((value) => value + 1)}>
                Start again
              </button>
              <button type="button" className="btn btn--ghost" onClick={onBack}>
                Back to idea
              </button>
            </div>
          </div>
        </div>
      )}

      {done && mode !== "simulation" && (
        <div className={`run__result run__result--${reportPayload ? verdict.tone : "pending"}`}>
          {reportLoading || !reportPayload ? (
            <InfinityLoader label="Preparing your result" />
          ) : (
            <>
              <div className="run__result-verdict">
                <span className={`verdict-chip verdict-chip--${verdict.tone}`}>
                  <Icon name={verdict.tone === "go" ? "circleCheck" : verdict.tone === "hold" ? "pause" : "stop"} size={15} />
                  {verdict.label}
                </span>
                <span className="run__result-score">
                  {reportPayload.scorecard?.overall ?? "–"}
                  <small>/100</small>
                </span>
              </div>
              <div className="run__result-copy">
                <strong>{verdict.meaning}</strong>
                <p>{summarizeText(reportPayload.summary ?? "", 2)}</p>
                <span className="run__result-meta">
                  {typeof reportPayload.evidence?.count === "number" &&
                    `${reportPayload.evidence.count} ${reportPayload.evidence.count === 1 ? "source" : "sources"} found`}
                  {band && ` · ${band}`}
                  {mockMode && " · Sample result from demo mode"}
                </span>
              </div>
              <button type="button" className="btn btn--primary btn--lg" onClick={onViewResult ?? onBack}>
                See the full result
                <Icon name="arrowRight" size={16} />
              </button>
            </>
          )}
        </div>
      )}

      {done && mode === "simulation" && (
        <div className="run__outcome run__outcome--good">
          <Icon name="circleCheck" size={22} />
          <div>
            <strong>Scenario run finished.</strong>
            <p>The result has been added to this idea.</p>
            <div className="run__outcome-actions">
              <button type="button" className="btn btn--primary" onClick={onViewResult ?? onBack}>
                See the result
              </button>
              <button type="button" className="btn btn--ghost" onClick={handleResumeSimulation}>
                Run more scenarios
              </button>
            </div>
          </div>
        </div>
      )}

      {!licenceBlocked && (
        <div className="run__body">
          <div className="run__stages card">
            <div className="run__summary" aria-live="polite">
              <span>
                {done
                  ? `All ${activeStages.length} steps finished`
                  : activeStages.some((s) => stageStates[s.id] === "failed")
                    ? `Stopped at step ${activeStages.findIndex((s) => stageStates[s.id] === "failed") + 1} of ${activeStages.length}`
                    : `Step ${Math.min(completedCount + 1, activeStages.length)} of ${activeStages.length}`}
              </span>
              <span className="run__elapsed">
                {isActive
                  ? `${formatElapsed(now - startedAt)}${mockMode ? "" : " · usually 3–8 minutes"}`
                  : ""}
              </span>
            </div>
            <div
              className="run__bar"
              role="progressbar"
              aria-label="Analysis progress"
              aria-valuemin={0}
              aria-valuemax={activeStages.length}
              aria-valuenow={completedCount}
              aria-valuetext={`${completedCount} of ${activeStages.length} steps finished`}
            >
              <span style={{ width: `${percent}%` }} />
            </div>
            <ol className="run__list">
              {activeStages.map((stage) => {
                const state = stageStates[stage.id] ?? "pending";
                return (
                  <li key={stage.id} className={`run__stage run__stage--${state}`}>
                    <span className="run__stage-icon" aria-hidden="true">
                      {state === "completed" ? (
                        <Icon name="check" size={14} />
                      ) : state === "failed" ? (
                        <Icon name="x" size={14} />
                      ) : state === "running" ? (
                        <span className="run__spinner" />
                      ) : null}
                    </span>
                    <span className="run__stage-copy">
                      <strong>{stage.label}</strong>
                      <small>
                        {state === "running" && latestForRunning?.message && !/^started /i.test(latestForRunning.message)
                          ? summarizeText(latestForRunning.message, 1)
                          : stage.detail}
                      </small>
                    </span>
                    <span className="run__stage-state">{STAGE_STATE_LABEL[state] ?? state}</span>
                  </li>
                );
              })}
            </ol>
            {isActive && (
              <p className="run__tip">
                <Icon name="info" size={15} />
                You can open other ideas from the sidebar while this runs. It keeps going in the background.
              </p>
            )}
          </div>

          <div className="run__side">
            <div className="card card--flush">
              <button
                type="button"
                className="disclosure"
                aria-expanded={activityOpen}
                aria-controls="run-activity"
                onClick={() => setActivityOpen((open) => !open)}
              >
                <Icon name={activityOpen ? "chevronDown" : "chevronRight"} size={18} />
                <span>
                  <strong>Activity log</strong>
                  <small>{logLines.length ? `${logLines.length} entries` : "Nothing yet"}</small>
                </span>
              </button>
              {activityOpen && (
                <div id="run-activity" className="run__log" tabIndex={0} aria-label="Activity log">
                  {logLines.length === 0 ? (
                    <p>Waiting for the first step to report in…</p>
                  ) : (
                    logLines.map((line, index) => <div key={`${line}-${index}`}>{line}</div>)
                  )}
                </div>
              )}
            </div>
            {isActive && !mockMode && (
              <div className="card run__reading">
                <h2>While you wait</h2>
                <p>
                  The verdict is a starting point, not a guarantee. Look at <strong>which risks</strong> drive it and
                  how many real sources back it up — those tell you what to test first.
                </p>
              </div>
            )}
            {showVisual ? (
              <SimulationVisual
                active={jobStatus === "running"}
                canvasRef={canvasRef}
                images={images}
                activeImageId={activeImageId}
                onSelectImage={setActiveImageId}
                imageLoading={imageLoading}
                telemetry={simulationTelemetry}
                networkStatus={openAiStatus}
                logEntries={logEntries}
              />
            ) : (
              (mode === "simulation" || simulationFeedItems.length > 0) &&
              isActive && (
                <button type="button" className="btn btn--ghost" onClick={() => setShowVisual(true)}>
                  Show scenario visualisation
                </button>
              )
            )}
          </div>
        </div>
      )}

      {jobStatus === "completed" && (
        <div className="card card--flush run__files">
          <button
            type="button"
            className="disclosure"
            aria-expanded={filesOpen}
            aria-controls="run-files"
            onClick={() => setFilesOpen((open) => !open)}
          >
            <Icon name={filesOpen ? "chevronDown" : "chevronRight"} size={18} />
            <span>
              <strong>Prototype files and exports</strong>
              <small>Parts list, blueprint, 3D preview and STL — also available from the result page</small>
            </span>
          </button>
        </div>
      )}

      {jobStatus === "completed" && filesOpen && (
        <div className="progress__results" id="run-files">
          <div className="progress__results-header">
            <div>
              <h3>Prototype & 3D outputs</h3>
              <p>Keep working here to generate assets and export prototypes.</p>
            </div>
            <div className="progress__results-actions">
              {openScadStatus && (
                <span
                  className={`progress__chip ${
                    openScadStatus.available ? "is-ready" : "is-alert"
                  }`}
                >
                  OpenSCAD {openScadStatus.available ? "detected" : "missing"}
                </span>
              )}
              <button
                type="button"
                className={`ghost progress__toggle ${
                  forceOpenScad ? "is-active" : ""
                }`}
                onClick={() => setForceOpenScad((prev) => !prev)}
              >
                Force OpenSCAD
              </button>
              <button
                type="button"
                className="primary"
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
                onClick={handleGenerateBlueprint}
                disabled={blueprintGenerating}
              >
                {blueprintGenerating ? "Generating..." : "Generate blueprint"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={handleGeneratePreview}
                disabled={previewGenerating}
              >
                {previewGenerating ? "Rendering..." : "Generate 3D preview"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={handleGenerateInfographic}
                disabled={infographicGenerating}
              >
                {infographicGenerating ? "Generating..." : "Simulation infographic"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={handleExportStl}
                disabled={stlExporting}
              >
                {stlExporting ? "Exporting..." : "Export STL"}
              </button>
              {recordError && <span className="progress__note">{recordError}</span>}
            </div>
          </div>
          {reportLoading ? (
            <div className="progress__results-body">
              <InfinityLoader label="Loading report details" />
            </div>
          ) : reportError ? (
            <div className="progress__error">{reportError}</div>
          ) : (
            <div className="progress__results-grid">
              <div className="progress__result-panel">
                <h4>Prototype plan</h4>
                {report?.payload.prototypePlan?.length ? (
                  <ul>
                    {report.payload.prototypePlan
                      .slice(0, executiveMode ? 3 : report.payload.prototypePlan.length)
                      .map((item, index) => (
                      <li key={`${item}-${index}`}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="progress__muted">Prototype plan not available.</p>
                )}
              </div>
              <div className="progress__result-panel">
                <h4>3D generation</h4>
                {report?.payload.cad ? (
                  <>
                    {report.payload.cad.engineLabel && (
                      <p className="progress__muted">
                        Engine: {report.payload.cad.engineLabel}
                      </p>
                    )}
                    <p>{summarizeText(report.payload.cad.summary, 2)}</p>
                    {report.payload.cad.primitive && (
                      <p className="progress__muted">
                        Primitive: {report.payload.cad.primitive}
                      </p>
                    )}
                    {report.payload.cad.dimensions && (
                      <p className="progress__muted">
                        Dimensions: {report.payload.cad.dimensions.width} x{" "}
                        {report.payload.cad.dimensions.height} x{" "}
                        {report.payload.cad.dimensions.depth}{" "}
                        {report.payload.cad.dimensions.unit}
                      </p>
                    )}
                    {report.payload.cad.outputs?.length ? (
                      <ul>
                        {report.payload.cad.outputs
                          .slice(0, executiveMode ? 3 : report.payload.cad.outputs.length)
                          .map((item, index) => (
                          <li key={`${item}-${index}`}>{item}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="progress__muted">No CAD outputs yet.</p>
                    )}
                  </>
                ) : (
                  <p className="progress__muted">3D generation output not available.</p>
                )}
              </div>
              <div className="progress__result-panel">
                <h4>AI simulation</h4>
                {report?.payload.simulation ? (
                  <>
                    {report.payload.simulation.engineLabel && (
                      <p className="progress__muted">
                        Engine: {report.payload.simulation.engineLabel}
                      </p>
                    )}
                    <p>{summarizeText(report.payload.simulation.summary, 2)}</p>
                    <p className="progress__muted">
                      Confidence: {report.payload.simulation.confidence}/100
                    </p>
                    {report.payload.simulation.recommendedPath && (
                      <p className="progress__muted">
                        Recommended path: {report.payload.simulation.recommendedPath}
                      </p>
                    )}
                    {report.payload.simulation.findings?.length ? (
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
                    ) : (
                      <p className="progress__muted">No simulation findings yet.</p>
                    )}
                    {showSimDetail && (
                      <>
                        {buildPlan?.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Build roadmap</span>
                            <ol>
                              {buildPlan
                                .slice(0, executiveMode ? 3 : buildPlan.length)
                                .map((item, index) => (
                                <li key={`${item}-${index}`}>{item}</li>
                              ))}
                            </ol>
                          </div>
                        ) : null}
                        {buildTimeline.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Milestone timeline</span>
                            <ul>
                              {buildTimeline
                                .slice(0, executiveMode ? 3 : 5)
                                .map((item, index) => (
                                <li key={`${item.label}-${index}`}>
                                  {item.label} {item.durationWeeks ? `(${item.durationWeeks} wk)` : ""}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {buildBudget ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Budget envelope</span>
                            <ul>
                              <li>Low: {formatBudget(buildBudget.low)}</li>
                              <li>Medium: {formatBudget(buildBudget.medium)}</li>
                              <li>High: {formatBudget(buildBudget.high)}</li>
                            </ul>
                          </div>
                        ) : null}
                        {complianceChecklist.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Compliance checklist</span>
                            <ul>
                              {complianceChecklist
                                .slice(0, executiveMode ? 3 : 5)
                                .map((item, index) => (
                                <li key={`${item}-${index}`}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {supplierScout.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Supplier scout</span>
                            <ul>
                              {supplierScout
                                .slice(0, executiveMode ? 2 : 4)
                                .map((item, index) => (
                                <li key={`${item.category}-${index}`}>
                                  {item.category}
                                  {item.leadTimeWeeks ? ` (${item.leadTimeWeeks} wk)` : ""}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {riskBurndown.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Risk burn-down</span>
                            <ul>
                              {riskBurndown
                                .slice(0, executiveMode ? 3 : 5)
                                .map((item, index) => (
                                <li key={`${item.stage}-${index}`}>
                                  {item.stage}: {item.riskRemaining}%
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {report.payload.simulation.actionPlan?.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Next steps</span>
                            <ol>
                              {report.payload.simulation.actionPlan
                                .slice(0, executiveMode ? 3 : 6)
                                .map((item, index) => (
                                <li key={`${item}-${index}`}>{item}</li>
                              ))}
                            </ol>
                          </div>
                        ) : null}
                        {report.payload.simulation.parameterSweep?.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Parameter sweep</span>
                            <ul>
                              {report.payload.simulation.parameterSweep
                                .slice(
                                  0,
                                  executiveMode
                                    ? 3
                                    : report.payload.simulation.parameterSweep.length
                                )
                                .map((item, index) => (
                                <li key={`${item}-${index}`}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {report.payload.simulation.materials?.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Material plan (BOM)</span>
                            <ul>
                              {report.payload.simulation.materials
                                .slice(
                                  0,
                                  executiveMode
                                    ? 3
                                    : report.payload.simulation.materials.length
                                )
                                .map((item, index) => (
                                <li key={`${item.item}-${index}`}>
                                  <strong>{item.item}</strong> — {item.quantity}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                        {report.payload.simulation.attempts?.length ? (
                          <div className="progress__attempts">
                            <span className="progress__muted">Simulation attempts</span>
                            <ul>
                              {report.payload.simulation.attempts
                                .slice(
                                  0,
                                  executiveMode
                                    ? 3
                                    : report.payload.simulation.attempts.length
                                )
                                .map((attempt, index) => (
                                <li key={`${attempt.label}-${index}`}>
                                  <strong>{attempt.label}</strong> — viability {attempt.viability}
                                  <div className="progress__muted">{attempt.approach}</div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      style={{ marginTop: 8, fontSize: "0.8rem" }}
                      onClick={() => setShowSimDetail((v) => !v)}
                    >
                      {showSimDetail ? "Collapse details ↑" : "Show full analysis ↓"}
                    </button>
                  </>
                ) : (
                  <p className="progress__muted">Simulation output not available.</p>
                )}
              </div>
              <div className="progress__result-panel">
                <h4>Blueprint preview</h4>
                {blueprint ? (
                  <img
                    src={blueprint.src}
                    alt={blueprint.label}
                    className="progress__blueprint"
                  />
                ) : (
                  <div className="progress__placeholder">
                    {blueprintGenerating ? (
                      <InfinityLoader label="Generating blueprint" />
                    ) : (
                      <span>No blueprint generated yet.</span>
                    )}
                  </div>
                )}
              </div>
              <div className="progress__result-panel">
                <h4>3D preview</h4>
                {cadPreview ? (
                  <img
                    src={cadPreview.src}
                    alt={cadPreview.label}
                    className="progress__blueprint"
                  />
                ) : (
                  <div className="progress__placeholder">
                    {previewGenerating ? (
                      <InfinityLoader label="Rendering preview" />
                    ) : (
                      <span>No 3D preview generated yet.</span>
                    )}
                  </div>
                )}
              </div>
              <div className="progress__result-panel">
                <h4>Simulation infographic</h4>
                {infographic ? (
                  <img
                    src={infographic.src}
                    alt={infographic.label}
                    className="progress__blueprint"
                  />
                ) : (
                  <div className="progress__placeholder">
                    {infographicGenerating ? (
                      <InfinityLoader label="Generating infographic" />
                    ) : (
                      <span>No infographic generated yet.</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

    </section>
  );
};
