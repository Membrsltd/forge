import { buildabilityScore, confidenceScore, originalityScore } from "./scoring.js";
import type {
  DraftRecord,
  EvidenceHit,
  JobLogEntry,
  JobRecord,
  ParsedIdeaInput,
  ReportPayload,
  ReportScorecard,
  SimulationSummary,
} from "./db.js";
import type { CriticalReview, NumericalTests } from "./db.js";
import type { CompoundCheck } from "./compound-check.js";
import type { LabResults } from "./db.js";
import { createAnalysisAgents } from "./analysis-agents.js";
import type { TechnicalAnalysis, NoveltyAnalysis, AgentScorecard } from "./analysis-agents.js";
import { loadConfig } from "./env.js";
import { effectiveResearchMode } from "./research.js";

export type AnalysisStage = {
  id: string;
  label: string;
};

export type AnalysisStatusPayload = {
  jobId: string;
  projectId: string;
  jobStatus: string;
  stages: Record<string, string>;
  log?: JobLogEntry;
};

export type StageStatus = "completed" | "skipped" | "failed";

export type StageResult = {
  status: StageStatus;
  message: string;
  numericalTests?: NumericalTests;
  compoundChecks?: CompoundCheck[];
  labResults?: LabResults;
  criticalReview?: CriticalReview;
  parsedIdea?: ParsedIdeaInput;
  evidenceHits?: EvidenceHit[];
  simulation?: SimulationSummary;
  cadSummary?: ReportPayload["cad"];
  technicalAnalysis?: TechnicalAnalysis;
  noveltyAnalysis?: NoveltyAnalysis;
  agentScorecard?: AgentScorecard;
  agentPrototypePlan?: string[];
};

type RawAgentOutcome = {
  status?: StageStatus;
  skipped?: boolean;
  message: string;
};

const explicitStatus = (raw: RawAgentOutcome): StageStatus | null => {
  if (raw.status === "completed" || raw.status === "skipped" || raw.status === "failed") {
    return raw.status;
  }
  if (raw.skipped === true) {
    return "skipped";
  }
  return null;
};

type StageContext = {
  projectId: string;
  draft: DraftRecord | null;
  parsedIdea: ParsedIdeaInput | null;
  evidenceHits: EvidenceHit[];
  simulation: SimulationSummary | null;
  cadSummary: ReportPayload["cad"] | null;
  technicalAnalysis: TechnicalAnalysis | null;
  noveltyAnalysis: NoveltyAnalysis | null;
  agentScorecard: AgentScorecard | null;
  agentPrototypePlan: string[] | null;
  numericalTests?: NumericalTests | null;
  compoundChecks?: CompoundCheck[] | null;
  criticalReview?: CriticalReview | null;
  labResults?: LabResults | null;
  analysisMode?: "ai" | "demo" | "offline";
  stageStatuses: Record<string, StageStatus | "cancelled">;
};

const asStringList = (value: unknown, limit = 8) =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, limit)
    : [];

const boundScore = (value: unknown) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

/** Model output is untrusted JSON; keep only well-formed fields. */
const sanitizeTechnical = (analysis: TechnicalAnalysis | null): ReportPayload["technical"] => {
  if (!analysis || typeof analysis !== "object") return undefined;
  return {
    feasibilityScore: boundScore(analysis.feasibilityScore),
    trlLevel: Math.min(9, Math.max(1, Math.round(Number(analysis.trlLevel) || 1))),
    keySubproblems: asStringList(analysis.keySubproblems),
    engineeringRisks: asStringList(analysis.engineeringRisks),
    rationale: typeof analysis.rationale === "string" ? analysis.rationale.trim() : "",
  };
};

const sanitizeNovelty = (analysis: NoveltyAnalysis | null): ReportPayload["novelty"] => {
  if (!analysis || typeof analysis !== "object") return undefined;
  const fto = analysis.ftoStatus;
  const conflicts = Array.isArray(analysis.conflictsFound) ? analysis.conflictsFound : [];
  return {
    noveltyScore: boundScore(analysis.noveltyScore),
    ftoStatus: fto === "clear" || fto === "blocked" ? fto : "caution",
    differentiators: asStringList(analysis.differentiators),
    conflictsFound: conflicts
      .filter((item) => item && typeof item === "object" && typeof item.title === "string")
      .slice(0, 8)
      .map((item) => ({
        title: item.title.trim(),
        overlapLevel:
          item.overlapLevel === "high" || item.overlapLevel === "medium" ? item.overlapLevel : "low",
        note: typeof item.note === "string" ? item.note.trim() : "",
      })),
    rationale: typeof analysis.rationale === "string" ? analysis.rationale.trim() : "",
  };
};

/** Engineering risks from the AI first, then anything flagged from the brief, without duplicates. */
export const mergeRisks = (engineeringRisks: string[], briefRisks: string[]) => {
  const seen = new Set<string>();
  return [...engineeringRisks, ...briefRisks].filter((risk) => {
    const key = risk.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

type PipelineExecution = {
  jobId: string;
  projectId: string;
  forceReparse?: boolean;
  emitStatus: (payload: AnalysisStatusPayload) => void;
  appendJobLog: (entry: JobLogEntry) => JobRecord;
  updateJobStage: (stageId: string, status: string) => JobRecord;
  completeJob: (status: string) => JobRecord;
  recordRun: (status: string) => void;
  loadDraft: () => DraftRecord | null;
  loadParsedIdea: () => ParsedIdeaInput | null;
  persistParsedIdea: (input: ParsedIdeaInput) => ParsedIdeaInput;
  saveEvidence: (payload: unknown) => void;
  saveReport: (payload: ReportPayload) => void;
  exportReportBundle?: (jobId: string) => Promise<string | void>;
  getPatentCache?: (query: string) => EvidenceHit[] | null;
  savePatentCache?: (query: string, hits: EvidenceHit[]) => void;
  listSimulationAttempts?: () => {
    label: string;
    hypothesis: string;
    approach: string;
    viability: number;
    blockers: string[];
    nextSteps: string[];
    signature: string;
  }[];
  saveSimulationAttempts?: (
    attempts: {
      label: string;
      hypothesis: string;
      approach: string;
      viability: number;
      blockers: string[];
      nextSteps: string[];
    }[]
  ) => void;
  generateReportImage?: (prompt?: string, label?: string) => Promise<void>;
  isCancelled?: () => boolean;
  abortSignal?: AbortSignal;
};

class CancelledError extends Error {
  constructor() {
    super("Analysis cancelled");
    this.name = "CancelledError";
  }
}

const isAbortError = (error: unknown) => {
  if (!error || typeof error !== "object") {
    return false;
  }
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  const message =
    "message" in error ? String((error as { message?: unknown }).message) : "";
  return name === "AbortError" || message.includes("aborted");
};

const stages: AnalysisStage[] = [
  { id: "parse", label: "Parsing" },
  { id: "evidence", label: "Evidence retrieval" },
  { id: "technical", label: "Technical reasoning" },
  { id: "novelty", label: "Novelty check" },
  { id: "modelling", label: "Numerical tests" },
  { id: "realworld", label: "Real-world simulations" },
  { id: "scoring", label: "Scoring" },
  { id: "review", label: "Critical review" },
  { id: "prototype", label: "Prototype plan" },
  { id: "cad", label: "3D generation" },
  { id: "simulation", label: "Simulation" },
];

const REQUIRED_STAGES = ["parse", "evidence", "scoring"] as const;

const stageOf = (id: string): AnalysisStage => {
  const stage = stages.find((item) => item.id === id);
  if (!stage) throw new Error(`Unknown stage ${id}`);
  return stage;
};

const runStage = async (
  execution: PipelineExecution,
  stage: AnalysisStage,
  context: StageContext,
  handler: () => Promise<StageResult>
) => {
  if (execution.isCancelled?.()) {
    throw new CancelledError();
  }
  execution.updateJobStage(stage.id, "running");
  const startLog = createLog(stage.id, "running", `Started ${stage.label}`);
  const startJob = execution.appendJobLog(startLog);
  emit(execution, startJob, startLog);

  try {
    const result = await handler();
    if (execution.isCancelled?.()) {
      throw new CancelledError();
    }
    if (result.status === "failed") {
      context.stageStatuses[stage.id] = "failed";
      throw new Error(result.message || `${stage.label} failed.`);
    }
    if (result.parsedIdea) {
      context.parsedIdea = execution.persistParsedIdea(result.parsedIdea);
    }
    if (result.evidenceHits) {
      context.evidenceHits = result.evidenceHits;
      execution.saveEvidence(result.evidenceHits);
    }
    if (result.simulation) {
      context.simulation = result.simulation;
    }
    if (result.cadSummary) {
      context.cadSummary = result.cadSummary;
    }
    if (result.technicalAnalysis) {
      context.technicalAnalysis = result.technicalAnalysis;
    }
    if (result.noveltyAnalysis) {
      context.noveltyAnalysis = result.noveltyAnalysis;
    }
    if (result.agentScorecard) {
      context.agentScorecard = result.agentScorecard;
    }
    if (result.agentPrototypePlan && result.agentPrototypePlan.length > 0) {
      context.agentPrototypePlan = result.agentPrototypePlan;
    }
    if (result.numericalTests) {
      context.numericalTests = result.numericalTests;
    }
    if (result.criticalReview) {
      context.criticalReview = result.criticalReview;
    }
    if (result.compoundChecks) {
      context.compoundChecks = result.compoundChecks;
    }
    if (result.labResults) {
      context.labResults = result.labResults;
    }
    if (result.status === "skipped") {
      context.stageStatuses[stage.id] = "skipped";
      execution.updateJobStage(stage.id, "skipped");
      const skippedLog = createLog(stage.id, "skipped", result.message);
      const skippedJob = execution.appendJobLog(skippedLog);
      emit(execution, skippedJob, skippedLog);
      return;
    }

    context.stageStatuses[stage.id] = "completed";
    execution.updateJobStage(stage.id, "completed");
    const doneLog = createLog(stage.id, "completed", result.message);
    const doneJob = execution.appendJobLog(doneLog);
    emit(execution, doneJob, doneLog);
  } catch (error) {
    const aborted = isAbortError(error);
    if (error instanceof CancelledError || execution.isCancelled?.() || aborted) {
      if (!execution.isCancelled?.() && !execution.abortSignal?.aborted && aborted) {
        context.stageStatuses[stage.id] = "failed";
        const failLog = createLog(
          stage.id,
          "failed",
          `Stage failed: ${stage.label} - request aborted or timed out.`
        );
        execution.updateJobStage(stage.id, "failed");
        const failedJob = execution.appendJobLog(failLog);
        emit(execution, failedJob, failLog);
        throw error;
      }
      context.stageStatuses[stage.id] = "cancelled";
      execution.updateJobStage(stage.id, "cancelled");
      const cancelLog = createLog(
        stage.id,
        "cancelled",
        `Stage cancelled: ${stage.label}.`
      );
      const cancelJob = execution.appendJobLog(cancelLog);
      emit(execution, cancelJob, cancelLog);
      throw new CancelledError();
    }
    context.stageStatuses[stage.id] = "failed";
    const message = userSafeError(error instanceof Error ? error.message : "Unknown error");
    execution.updateJobStage(stage.id, "failed");
    const failLog = createLog(
      stage.id,
      "failed",
      `Stage failed: ${stage.label} - ${message}`
    );
    const failedJob = execution.appendJobLog(failLog);
    emit(execution, failedJob, failLog);
    throw error;
  }
};

const runStages = async (
  execution: PipelineExecution,
  context: StageContext
): Promise<void> => {
  const agents = createAnalysisAgents({
    cache:
      execution.getPatentCache && execution.savePatentCache
        ? {
            get: execution.getPatentCache,
            set: execution.savePatentCache,
          }
        : undefined,
    signal: execution.abortSignal,
    onSimulationEvent: (message: string) => {
      const log = createLog("simulation", "running", message);
      const job = execution.appendJobLog(log);
      emit(execution, job, log);
    },
    listSimulationAttempts: execution.listSimulationAttempts,
    saveSimulationAttempts: execution.saveSimulationAttempts,
  });
  context.analysisMode = agents.mode;
  const buildImagePrompts = (parsed: ParsedIdeaInput | null) => {
    if (!parsed) {
      return [];
    }
    const base = `Photorealistic product render of: ${parsed.summary}. Materials: ${parsed.constraints.join(
      ", "
    )}. Environment: ${parsed.environment.join(", ")}. No text or labels.`;
    return [
      {
        label: "Concept render A",
        prompt: `${base} Angled hero shot, clean studio lighting, real-world materials, shallow depth of field, high detail.`,
      },
      {
        label: "Concept render B",
        prompt: `${base} In-use scene with natural lighting, realistic context, no diagrams, high detail.`,
      },
    ];
  };

  const ensureNotCancelled = () => {
    if (execution.isCancelled?.()) {
      throw new CancelledError();
    }
  };

  ensureNotCancelled();
  await runStage(execution, stageOf("parse"), context, async () => {
    const result = await agents.parse(
      context.draft as DraftRecord,
      context.parsedIdea,
      Boolean(execution.forceReparse)
    );
    const explicit = explicitStatus(result);
    const status: StageStatus =
      explicit === "failed" || explicit === "skipped" || !result.parsedIdea
        ? "failed"
        : "completed";
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("evidence"), context, async () => {
    const result = await agents.evidence(context.parsedIdea);
    const explicit = explicitStatus(result);
    if (explicit) {
      return { status: explicit, message: result.message, evidenceHits: result.hits };
    }
    if (!Array.isArray(result.hits)) {
      return { status: "failed", message: result.message };
    }
    if (result.hits.length === 0 && /^evidence fetch failed\b/i.test(result.message)) {
      return { status: "failed", message: result.message };
    }
    if (result.hits.length === 0 && agents.mode !== "demo") {
      const config = loadConfig();
      const unconfigured =
        (!config.patentApiKey || !config.patentBaseUrl) &&
        effectiveResearchMode(config) === "off";
      if (unconfigured) {
        return {
          status: "skipped",
          message: "Evidence search is not configured, so no evidence was collected.",
          evidenceHits: result.hits,
        };
      }
    }
    return { status: "completed", message: result.message, evidenceHits: result.hits };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("technical"), context, async () => {
    const result = await agents.technical(context.parsedIdea, context.evidenceHits);
    const status = explicitStatus(result) ?? (result.technicalAnalysis ? "completed" : "failed");
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("novelty"), context, async () => {
    const result = await agents.novelty(context.parsedIdea, context.evidenceHits);
    const status = explicitStatus(result) ?? (result.noveltyAnalysis ? "completed" : "failed");
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("modelling"), context, async () => {
    const result = await agents.modelling(context.parsedIdea, context.evidenceHits, context.technicalAnalysis);
    const hasOutput = Boolean(result.numericalTests || (result.compoundChecks && result.compoundChecks.length > 0));
    const status = explicitStatus(result) ?? (hasOutput ? "completed" : "failed");
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("realworld"), context, async () => {
    const result = await agents.realworld(context.parsedIdea, context.compoundChecks ?? null);
    const status = explicitStatus(result) ?? (result.labResults ? "completed" : "failed");
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("scoring"), context, async () => {
    const result = await agents.scoring(
      context.parsedIdea,
      context.evidenceHits,
      context.technicalAnalysis,
      context.noveltyAnalysis,
      context.numericalTests ?? null,
      context.compoundChecks ?? null,
      context.labResults ?? null
    );
    const explicit = explicitStatus(result);
    const status: StageStatus =
      explicit === "failed" || explicit === "skipped" || !result.agentScorecard
        ? "failed"
        : "completed";
    const message =
      status === "failed" && agents.mode === "ai" && !result.agentScorecard
        ? `The AI did not return a usable assessment, so no verdict was produced. ${result.message}`
        : result.message;
    return { ...result, status, message };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("review"), context, async () => {
    const result = await agents.review(
      context.parsedIdea,
      context.evidenceHits,
      context.technicalAnalysis,
      context.noveltyAnalysis,
      context.agentScorecard,
      context.numericalTests ?? null,
      context.compoundChecks ?? null,
      context.labResults ?? null
    );
    const status = explicitStatus(result) ?? (result.criticalReview ? "completed" : "failed");
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("prototype"), context, async () => {
    const result = await agents.prototype(context.parsedIdea, context.technicalAnalysis);
    const hasPlan = Array.isArray(result.agentPrototypePlan) && result.agentPrototypePlan.length > 0;
    const status = explicitStatus(result) ?? (hasPlan ? "completed" : "failed");
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("cad"), context, async () => {
    const result = await agents.cad(context.parsedIdea);
    const status =
      explicitStatus(result) ??
      (!result.cadSummary
        ? "failed"
        : result.cadSummary.engine === "disabled"
          ? "skipped"
          : "completed");
    return { ...result, status };
  });

  ensureNotCancelled();
  await runStage(execution, stageOf("simulation"), context, async () => {
    const simulationResult = await agents.simulation(context.parsedIdea);
    const sim = simulationResult.simulation;
    const isFallbackFailure =
      sim?.engine === "disabled" &&
      Array.isArray(sim.validationPlan) &&
      sim.validationPlan.length > 0;
    const status =
      explicitStatus(simulationResult) ??
      (!sim || !sim.engine || isFallbackFailure
        ? "failed"
        : sim.engine === "disabled"
          ? "skipped"
          : "completed");
    if (status === "completed" && execution.generateReportImage) {
      const prompts = buildImagePrompts(context.parsedIdea);
      for (const item of prompts) {
        try {
          await execution.generateReportImage(item.prompt, item.label);
        } catch (error) {
          // An image failure must not fail the simulation, so carry on -- but
          // leave the reason in the job log, which used to show a clean run
          // with no images and no word why. A cancelled run stops here; the
          // next cancellation check reports it as cancelled, not as N failed
          // images.
          if (execution.isCancelled?.() || execution.abortSignal?.aborted) break;
          const message = error instanceof Error ? error.message.slice(0, 200) : "unknown error";
          const imageLog = createLog("simulation", "warning", `Report image "${item.label}" was not generated: ${message}`);
          emit(execution, execution.appendJobLog(imageLog), imageLog);
        }
      }
    }
    return { ...simulationResult, status };
  });
};

const emit = (execution: PipelineExecution, job: JobRecord, log?: JobLogEntry) => {
  execution.emitStatus({
    jobId: job.id,
    projectId: job.projectId,
    jobStatus: job.status,
    stages: job.stages,
    log,
  });
};

const createLog = (stage: string, status: string, message: string): JobLogEntry => ({
  timestamp: new Date().toISOString(),
  stage,
  status,
  message,
});

const userSafeError = (message: string) => {
  if (/401|invalid_api_key|incorrect api key|unauthorized/i.test(message)) {
    return "The selected AI service rejected the connection. Open Setup & connections to fix it, or choose demo mode.";
  }
  if (/econnrefused|failed to fetch|network/i.test(message)) {
    return "The selected AI service could not be reached. Check that it is running, then try again.";
  }
  return message.replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim();
};

const clampScore = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

const inferPrimitive = (parsed: ParsedIdeaInput | null) => {
  if (!parsed) {
    return "box";
  }
  const text = [parsed.title, parsed.summary, ...(parsed.constraints ?? [])]
    .join(" ")
    .toLowerCase();
  if (/(cylinder|tube|pipe|bottle|rod|column)/.test(text)) {
    return "cylinder";
  }
  if (/(sphere|ball|dome|orb|bubble)/.test(text)) {
    return "sphere";
  }
  if (/(panel|plate|sheet|screen|slab)/.test(text)) {
    return "plate";
  }
  return "box";
};

const parseDimensions = (parsed: ParsedIdeaInput | null) => {
  const fallback = { width: 100, height: 60, depth: 40, unit: "mm" };
  if (!parsed) {
    return fallback;
  }
  const text = [parsed.summary, ...(parsed.constraints ?? [])].join(" ");
  const regex = /(\d+(?:\.\d+)?)\s*(mm|cm|m)/gi;
  const values: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const raw = Number.parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if (Number.isNaN(raw)) {
      continue;
    }
    const scale = unit === "m" ? 1000 : unit === "cm" ? 10 : 1;
    values.push(raw * scale);
  }
  if (values.length === 0) {
    return fallback;
  }
  const clamp = (value: number) =>
    Math.max(20, Math.min(500, Math.round(value)));
  if (values.length === 1) {
    const size = clamp(values[0]);
    return { width: size, height: size, depth: size, unit: "mm" };
  }
  if (values.length === 2) {
    const width = clamp(values[0]);
    const height = clamp(values[1]);
    const depth = clamp((width + height) / 2);
    return { width, height, depth, unit: "mm" };
  }
  return {
    width: clamp(values[0]),
    height: clamp(values[1]),
    depth: clamp(values[2]),
    unit: "mm",
  };
};

const scenarioRan = (simulation: SimulationSummary | null): boolean =>
  Boolean(simulation) && (simulation as { engine?: string }).engine !== "disabled";

export const buildScorecard = (
  parsed: ParsedIdeaInput | null,
  evidenceHits: EvidenceHit[],
  simulation: SimulationSummary | null,
  agentScorecard: AgentScorecard | null
): ReportScorecard => {
  // Apply a simulation confidence adjustment on top of the scorecard.
  const simulationAdjustment =
    simulation?.success === false ? -8 : simulation?.success === true ? 3 : 0;

  // If an AI-reasoned scorecard is available, use it (Gap 14 fix).
  if (agentScorecard) {
    const technicalPlausibility = clampScore(
      agentScorecard.technicalPlausibility + simulationAdjustment
    );
    const overall = clampScore(
      technicalPlausibility * 0.3 +
        agentScorecard.noveltyRisk * 0.25 +
        agentScorecard.complexity * 0.2 +
        agentScorecard.costRealism * 0.15 +
        agentScorecard.assumptionImpact * 0.1
    );

    const simulationNote =
      simulationAdjustment !== 0
        ? ` The scenario check ${simulationAdjustment > 0 ? "raised" : "lowered"} the buildability score by ${Math.abs(simulationAdjustment)} points.`
        : scenarioRan(simulation) && typeof simulation?.confidence === "number"
          ? ` Scenario check confidence: ${simulation.confidence}/100.`
          : "";

    return {
      overall,
      technicalPlausibility,
      noveltyRisk: agentScorecard.noveltyRisk,
      complexity: agentScorecard.complexity,
      costRealism: agentScorecard.costRealism,
      assumptionImpact: agentScorecard.assumptionImpact,
      rationale: {
        ...(agentScorecard.rationale ?? {}),
        overall:
          (agentScorecard.rationale?.overall ?? "") +
          simulationNote,
        technicalPlausibility:
          (agentScorecard.rationale?.technicalPlausibility ?? "") +
          (simulationAdjustment !== 0
            ? ` Scenario check adjustment: ${simulationAdjustment > 0 ? "+" : ""}${simulationAdjustment} points.`
            : ""),
      },
    };
  }

  // Fallback: formula-based scoring (used when no API key or scoring agent failed).
  const constraintsCount = parsed?.constraints.length ?? 0;
  const assumptionsCount = parsed?.assumptions.length ?? 0;
  const risksCount = parsed?.risks.length ?? 0;
  const evidenceCount = evidenceHits.length;
  const evidenceAvg =
    evidenceHits.length === 0
      ? 0
      : Math.round(
          evidenceHits.reduce((sum, hit) => sum + (hit.score ?? 0), 0) /
            evidenceHits.length
        );
  const costKeywords = (parsed?.constraints ?? []).some((item) =>
    /(cheap|low[-\s]?cost|budget|affordable)/i.test(item)
  );
  const costPenalty = costKeywords ? 0 : constraintsCount * 2;

  const simulationPenalty =
    simulation?.success === false
      ? 12
      : simulation?.success === true
        ? -4
        : 0;
  const technical = clampScore(85 - constraintsCount * 5 - risksCount * 7 - simulationPenalty);
  const novelty = clampScore(90 - evidenceCount * 6 - Math.round(evidenceAvg / 8));
  const complexity = clampScore(88 - constraintsCount * 7 - assumptionsCount * 3);
  const cost = clampScore(82 - constraintsCount * 4 - costPenalty - Math.max(0, simulationPenalty - 4));
  const assumptionImpact = clampScore(92 - assumptionsCount * 8);
  const overall = clampScore(
    technical * 0.3 +
      novelty * 0.25 +
      complexity * 0.2 +
      cost * 0.15 +
      assumptionImpact * 0.1
  );

  return {
    overall,
    technicalPlausibility: technical,
    noveltyRisk: novelty,
    complexity,
    costRealism: cost,
    assumptionImpact,
    rationale: {
      overall:
        "Weighted composite (technical 30%, novelty 25%, complexity 20%, cost 15%, assumptions 10%). Formula-based fallback — connect OpenAI API for AI-reasoned scoring.",
      technicalPlausibility: `Constraints: ${constraintsCount}, risks: ${risksCount}, simulation penalty: ${simulationPenalty}.`,
      noveltyRisk: `Evidence hits: ${evidenceCount}, avg relevance: ${evidenceAvg}.`,
      complexity: `Constraints: ${constraintsCount}, assumptions: ${assumptionsCount}.`,
      costRealism: costKeywords
        ? "Cost constraints mention affordability; lower penalty applied."
        : `Constraints: ${constraintsCount} applied as cost pressure.`,
      assumptionImpact: `Assumptions recorded: ${assumptionsCount}.`,
    },
  };
};

/**
 * What the simulation measured about whether the targets are reachable at all.
 * Supplied by diagnose() in quant-sim.ts; absent when no model could be built.
 */
/**
 * POLICY. How comfortably each target must be met, on average, before the app
 * will say "build this".
 *
 * Gated on the mean per-target pass rate rather than the joint rate, and that
 * choice was measured rather than guessed. One unchanged idea submitted five
 * times gave these:
 *
 *   joint pass rate    30.0 - 88.9    spread 58.9    sd 22.8
 *   mean per-target    73.8 - 97.2    spread 23.4    sd  8.8
 *   weakest target     34.2 - 89.1    spread 54.9    sd 22.6
 *
 * The joint rate is the least stable number the app produces, because it falls
 * mechanically as the model invents more targets — those runs carried three,
 * four and five — so comparing one run's joint rate with another's compares
 * different models. Gating Go on it, which is what I did first, rests the
 * app's strongest recommendation on its flimsiest measurement. The mean
 * per-target rate does not degrade with target count and came out roughly two
 * and a half times steadier.
 *
 * 85% is a judgement: on average each target met in about six trials out of
 * seven. It is not tuned to make any particular idea pass, and moving it
 * should take evidence.
 *
 * Steadier is not steady. At sd 8.8 this still moves run to run, and the
 * honest fix for that is to stop regenerating the model for an unchanged idea
 * rather than to keep hunting for a more robust statistic.
 */
const GO_MEAN_REQUIREMENT_PCT = 85;

export type VerdictDiagnosis = {
  /**
   * Pass rate per target, 0-100. Needed because the mean of these is what Go
   * is gated on: unlike the joint rate it does not fall away as the model
   * invents more targets.
   */
  requirementPassRates?: number[];
  kind: "reachable" | "over_constrained" | "mechanism_fails";
  allPassBase: number;
  allPassCeiling: number;
  blocking: { label: string; target: number; op: ">=" | "<="; bestCase: number; shortBy: number }[];
  retarget?: { label: string; from: number; op: ">=" | "<="; to: number }[];
};

export const buildDecision = (
  scorecard: ReturnType<typeof buildScorecard>,
  simulation: SimulationSummary | null,
  evidenceHits: EvidenceHit[],
  prototypePlan: string[],
  diagnosis?: VerdictDiagnosis | null
) => {
  // A scenario check that was switched off or could not run says nothing about
  // the idea, so it must not drag the verdict or the confidence down.
  const simulationConfidence = scenarioRan(simulation) ? simulation?.confidence ?? null : null;
  const blendedConfidence = simulationConfidence !== null
    ? Math.round((scorecard.overall + simulationConfidence) / 2)
    : scorecard.overall;
  const hasEvidence = evidenceHits.length > 0;
  const evidenceNote = hasEvidence
    ? `${evidenceHits.length} ${evidenceHits.length === 1 ? "source" : "sources"} reviewed.`
    : "No external sources checked.";
  // The verdict follows the published score bands (Go from 78, Hold from 55).
  // The scenario check already moves the score itself; its only extra say is
  // that a weak check keeps a high score at Hold, and that is stated in `note`.
  let verdict: "Go" | "Hold" | "No-go";
  let note: string | undefined;

  // The steadiest quantitative signal the run produces; see
  // GO_MEAN_REQUIREMENT_PCT for the measurement behind that claim.
  const perRequirement = (diagnosis?.requirementPassRates ?? []).filter((rate) => Number.isFinite(rate));
  const meanRequirementPass = perRequirement.length
    ? perRequirement.reduce((total, rate) => total + rate, 0) / perRequirement.length
    : null;

  /**
   * No-go is reserved for measured impossibility.
   *
   * The score it used to rest on is a blend of five numbers the model wrote,
   * weighted 0.3/0.25/0.2/0.15/0.1, with novelty at a quarter of it and the
   * No-go band at anything under 55. An idea that is entirely buildable and
   * entirely unoriginal therefore could not escape No-go: a battery-free
   * doorbell came back at 43 with feasibilityScore 90 and TRL 9 in the same
   * report. Across six consecutive real analyses the app said No-go six times,
   * to two impossible ideas, one shipping product and three ordinary
   * engineering problems.
   *
   * Where the simulation has measured whether the targets are reachable, that
   * measurement decides, because it is arithmetic over the model's own stated
   * ranges rather than an opinion. Novelty and cost belong in the report — the
   * doorbell's prior art is the most useful thing in it — but they are not
   * grounds for declaring something unbuildable.
   */
  if (diagnosis) {
    if (diagnosis.kind === "mechanism_fails") {
      const worst = diagnosis.blocking[0];
      verdict = "No-go";
      note =
        `Even with every uncertain quantity at the favourable end of its own stated range, ${diagnosis.allPassCeiling}% of ` +
        `trials meet every target` +
        (worst
          ? `, because "${worst.label}" reaches ${worst.bestCase} against a target of ${worst.op} ${worst.target}` +
            (Number.isFinite(worst.shortBy) ? ` — short by about ${worst.shortBy}x` : " — it never reaches it at all")
          : "") +
        `. Relaxing the other targets does not rescue it.`;
    } else if (diagnosis.kind === "over_constrained") {
      // The design works. The specification is the problem, and saying "No-go"
      // here sends someone away from a thing they could build.
      verdict = "Hold";
      note =
        `Each target is reachable on its own but not all at once. ` +
        diagnosis.blocking
          .map((entry) => `"${entry.label}" gets to ${entry.bestCase} against ${entry.op} ${entry.target}`)
          .join("; ") +
        `. The design is sound; these targets are tighter than it can be, so moving them is the realistic route rather ` +
        `than abandoning the idea.` +
        (diagnosis.retarget?.length
          ? ` It becomes buildable at ${diagnosis.retarget
              .map((entry) => `${entry.label} ${entry.op} ${entry.to}`)
              .join(", ")} — figures the design already achieves, so they need no further engineering.`
          : "");
    } else if (
      meanRequirementPass !== null &&
      meanRequirementPass >= GO_MEAN_REQUIREMENT_PCT &&
      (simulationConfidence ?? 75) >= 70
    ) {
      /**
       * Go, earned by measurement rather than by the blended score.
       *
       * Fixing No-go left Go gated behind `scorecard.overall >= 78`, and that
       * band is unreachable for anything unoriginal. The four non-novelty
       * weights sum to 0.75, so with noveltyRisk at 0 the score cannot exceed
       * 75 however good the engineering is. A microwave oven scored 64 with
       * technical plausibility 99 and every target met in 78% of trials: no
       * amount of merit could have produced a Go for it, which is the same
       * defect as before pointing the other way.
       *
       * So Go rests on the base pass rate — the share of trials meeting every
       * target as the design stands — and not on the ceiling, which only says
       * what happens if every uncertainty lands well. "It works if everything
       * goes right" is not a recommendation to build.
       */
      verdict = "Go";
      note =
        `Each target is met in ${Math.round(meanRequirementPass)}% of trials on average, and all of them together in ` +
        `${diagnosis.allPassBase}%. ${evidenceNote} This is a measured result over the stated ranges, so ` +
        `originality does not enter it: an idea can be entirely unoriginal and still be the right thing to build.`;
    } else if (meanRequirementPass !== null && meanRequirementPass >= GO_MEAN_REQUIREMENT_PCT) {
      verdict = "Hold";
      note = `Each target is met in ${Math.round(meanRequirementPass)}% of trials on average, which would be enough to proceed, but the scenario check came back at ${simulationConfidence}/100 (70 needed), so this stays at Hold until that is resolved.`;
    } else {
      // Reachable: the targets are met when the uncertain quantities land well,
      // so this is an engineering problem and not a dead end.
      verdict = "Hold";
      note =
        `The targets are reachable: ${diagnosis.allPassCeiling}% of trials meet all of them when each uncertain quantity ` +
        `lands at the favourable end of its own stated range, against ${diagnosis.allPassBase}% as things stand. What ` +
        `remains is engineering, not impossibility.`;
    }
  } else if (scorecard.overall >= 78) {
    if ((simulationConfidence ?? 75) >= 70) {
      verdict = "Go";
    } else {
      verdict = "Hold";
      note = `The score is high enough for Go, but the scenario check came back at ${simulationConfidence}/100 (70 needed), so this stays at Hold until that is resolved.`;
    }
  } else if (scorecard.overall >= 55) {
    verdict = "Hold";
  } else {
    verdict = "No-go";
  }
  const rationaleParts = [
    `Score ${scorecard.overall}/100.`,
    simulationConfidence !== null
      ? `Scenario check ${simulationConfidence}/100.`
      : "Scenario check not run.",
    evidenceNote,
  ];
  const nextSteps = prototypePlan.length
    ? prototypePlan.slice(0, 3)
    : verdict === "No-go"
      ? ["Re-scope constraints", "Collect stronger evidence", "Re-run simulation"]
      : ["Define the first prototype step", "Run a focused validation test"];
  return {
    verdict,
    confidence: blendedConfidence,
    rationale: rationaleParts.join(" "),
    note,
    nextSteps,
  };
};

const buildReportPayload = (context: StageContext): ReportPayload => {
  const generatedAt = new Date().toISOString();
  const parsed = context.parsedIdea;
  const evidenceHits = context.evidenceHits;
  const scorecard = buildScorecard(
    parsed,
    evidenceHits,
    context.simulation,
    context.agentScorecard
  );
  const dimensions = parseDimensions(parsed);
  const primitive = inferPrimitive(parsed);
  const fallbackCad: ReportPayload["cad"] = {
    summary: `Generated a primitive ${primitive} model placeholder. Export blueprint and STL to continue CAD work.`,
    outputs: ["Blueprint (SVG)", `Prototype STL (${primitive})`],
    primitive,
    dimensions,
    engine: "primitive",
    engineLabel: "Primitive",
  };
  const cadSummary = context.cadSummary ?? fallbackCad;

  const title = parsed?.title || "Untitled idea";
  const summary = parsed?.summary || "No summary captured.";
  const evidenceCount = evidenceHits.length;

  // Use AI-generated prototype plan if available; otherwise fall back to generic steps.
  const prototypePlan =
    context.agentPrototypePlan && context.agentPrototypePlan.length > 0
      ? context.agentPrototypePlan
      : [
          "Build a low-fidelity prototype to validate core mechanics.",
          "Run a small user test to validate assumptions and constraints.",
          "Estimate cost drivers with supplier or component quotes.",
        ];

  // The measured finding about whether the targets are reachable governs the
  // verdict where it exists; see buildDecision.
  const decision = buildDecision(
    scorecard,
    context.simulation,
    evidenceHits,
    prototypePlan,
    context.numericalTests?.diagnosis ?? null
  );
  const technical = sanitizeTechnical(context.technicalAnalysis);
  const novelty = sanitizeNovelty(context.noveltyAnalysis);

  /**
   * The computed scores, decomposed so each number can be checked by hand.
   *
   * These were written and tested and then not connected to anything, which
   * meant the report still carried only the blended score the model wrote — the
   * one that scored identical input 25 and 19 on separate runs. A module with
   * passing tests that no code path reaches changes nothing a user sees.
   *
   * They sit alongside the old scorecard rather than replacing it, because the
   * verdict, the saved reports already in the database and the renderer all
   * read scorecard.overall, and swapping it underneath them would be a larger
   * change made carelessly. What this does is put a reproducible, itemised
   * number in front of the reader next to the opinion, including the honest
   * null when nothing was measured.
   */
  const measured = {
    allPassRate: context.numericalTests?.allPassRate,
    trials: context.numericalTests?.trials,
    requirementPassRates: context.numericalTests?.requirements?.map((entry) => entry.passRate),
    physicsChecks: context.labResults?.physicsChecks?.map((entry) => ({
      dimensionsMatch: entry.dimensionsMatch,
      withinTolerance: entry.withinTolerance,
      error: entry.error,
    })),
    compounds: context.labResults?.compounds?.map((entry) => ({ parsed: Boolean(entry.cheminfo) })),
    // Counted from the run's own record of which labs returned something.
    labsRan: context.labResults?.ran
      ? Object.values(context.labResults.ran).filter(Boolean).length
      : undefined,
    priorArt: (novelty?.conflictsFound ?? []).map((entry) => ({ overlapLevel: entry.overlapLevel })),
    sourceCount: evidenceCount,
  };
  const computedScore = {
    buildability: buildabilityScore(measured),
    originality: originalityScore(measured),
    confidence: confidenceScore(measured),
  };

  return {
    reportVersion: 1,
    computedScore,
    generatedAt,
    // Lead with the reasoning behind the verdict; the idea text itself is already on screen.
    summary:
      scorecard.rationale?.overall?.trim() ||
      technical?.rationale ||
      `Feasibility assessment of "${title}". ${summary}`,
    decision,
    scorecard,
    analysisMode: context.analysisMode,
    technical,
    novelty,
    assumptions: parsed?.assumptions ?? [],
    risks: mergeRisks(technical?.engineeringRisks ?? [], parsed?.risks ?? []),
    evidence: {
      count: evidenceCount,
      highlights: evidenceHits.slice(0, 3),
    },
    prototypePlan,
    cad: cadSummary,
    simulation: context.simulation ?? undefined,
    numericalTests: context.numericalTests ?? undefined,
    compoundChecks: context.compoundChecks && context.compoundChecks.length > 0 ? context.compoundChecks : undefined,
    labResults: context.labResults ?? undefined,
    criticalReview: context.criticalReview ?? undefined,
  };
};

export const runAnalysisPipeline = {
  stages: stages.map((stage) => stage.id),
  execute: async (execution: PipelineExecution) => {
    const context: StageContext = {
      projectId: execution.projectId,
      draft: execution.loadDraft(),
      parsedIdea: execution.loadParsedIdea(),
      evidenceHits: [],
      simulation: null,
      cadSummary: null,
      technicalAnalysis: null,
      noveltyAnalysis: null,
      agentScorecard: null,
      agentPrototypePlan: null,
      stageStatuses: {},
    };

    const startLog = createLog("pipeline", "running", "Analysis started");
    const startJob = execution.appendJobLog(startLog);
    emit(execution, startJob, startLog);

    try {
      if (!context.draft) {
        throw new Error("Draft missing. Complete the idea wizard first.");
      }

      await runStages(execution, context);

      const failedStages = Object.entries(context.stageStatuses)
        .filter(([, status]) => status === "failed")
        .map(([stageId]) => stageId);
      if (failedStages.length > 0) {
        throw new Error(
          `Analysis cannot publish a verdict because stage(s) failed: ${failedStages.join(", ")}.`
        );
      }

      const missingRequired = REQUIRED_STAGES.filter((stageId) => {
        const status = context.stageStatuses[stageId];
        return stageId === "evidence"
          ? status !== "completed" && status !== "skipped"
          : status !== "completed";
      });
      if (missingRequired.length > 0 || !context.parsedIdea || !context.agentScorecard) {
        const label = missingRequired.length > 0 ? missingRequired.join(", ") : "parse/scoring";
        throw new Error(
          `Analysis cannot publish a verdict because required stage(s) did not complete: ${label}.`
        );
      }

      const report = buildReportPayload(context);
      execution.saveReport(report);
      if (execution.exportReportBundle) {
        try {
          const bundlePath = await execution.exportReportBundle(execution.jobId);
          if (bundlePath) {
            const bundleLog = createLog(
              "pipeline",
              "completed",
              `Report bundle exported: ${bundlePath}`
            );
            execution.appendJobLog(bundleLog);
          }
        } catch (error) {
    const message = userSafeError(error instanceof Error ? error.message : "Unknown error");
          const bundleLog = createLog(
            "pipeline",
            "completed",
            `Report bundle export failed: ${message}`
          );
          execution.appendJobLog(bundleLog);
        }
      }

      const completeLog = createLog("pipeline", "completed", "Analysis complete");
      execution.appendJobLog(completeLog);
      const completedJob = execution.completeJob("completed");
      execution.recordRun("completed");
      emit(execution, completedJob, completeLog);
    } catch (error) {
      if (error instanceof CancelledError) {
        const cancelLog = createLog("pipeline", "cancelled", "Analysis cancelled.");
        execution.appendJobLog(cancelLog);
        const cancelledJob = execution.completeJob("cancelled");
        execution.recordRun("cancelled");
        emit(execution, cancelledJob, cancelLog);
        return;
      }
      const message = error instanceof Error ? error.message : "Unknown error";
      const failLog = createLog("pipeline", "failed", `Analysis failed: ${message}`);
      execution.appendJobLog(failLog);
      const failedJob = execution.completeJob("failed");
      execution.recordRun("failed");
      emit(execution, failedJob, failLog);
    }
  },
};
