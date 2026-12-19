import { app, BrowserWindow, ipcMain as electronIpcMain, dialog, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import {
  acceptDisclaimer,
  DraftInput,
  EvidenceHit,
  JobLogEntry,
  ParsedIdeaInput,
  appendJobLog,
  completeJob,
  createProject,
  createJob,
  deleteProject,
  getProjectSettings,
  getDraft,
  getJobById,
  getLatestJob,
  getParsedIdea,
  getLatestReport,
  appendSimLabAttempt,
  completeSimLabRun,
  createSimLabRun,
  getSimLabRun,
  listSimLabAttempts,
  listSimLabRuns,
  saveSimLabCheckpoint,
  updateSimLabStatus,
  getReportByJob,
  listEvidenceSnapshots,
  listJobs,
  listProjects,
  failInterruptedJobs,
  markInterruptedSimLabRunsResumable,
  listProjectMedia,
  listReportMedia,
  listExportBundles,
  listSimulationAttempts,
  listSimulationProviders,
  getSimulationProvider,
  listExperiments,
  saveExperiment,
  listDecisionLog,
  addDecisionLogEntry,
  getPatentCache,
  renameProject,
  recordRun,
  savePatentCache,
  saveDraft,
  saveEvidence,
  saveParsedIdea,
  saveReportMedia,
  deleteReportMediaForFile,
  saveReport,
  saveExportBundle,
  saveSimulationAttempts,
  saveSimulationProvider,
  deleteSimulationProvider,
  updateJobStage,
} from "./db.js";
import type {
  AssumptionMapEntry,
  ReportMediaRecord,
  SimulationProviderRecord,
} from "./db.js";
import { runAnalysisPipeline, type AnalysisStatusPayload } from "./pipeline.js";
import {
  loadConfig,
  mergeConfigSecrets,
  redactConfigSecrets,
  saveConfig,
  scrubSecrets,
  scrubSecretsDeep,
  type AppConfig,
  staleKeyForChangedAddress,
} from "./env.js";
import { createOpenAIClient } from "./integrations/openai.js";
import { createLLMClient, resolveLlm } from "./integrations/llm.js";
import { getCodexAppServer } from "./integrations/codex.js";
import { createLocalImageClient } from "./integrations/local-image.js";
import { generateNanoBananaImage } from "./integrations/nanoBananaImage.js";
import { generateGrokImage, generateGrokVideo, grokStatus } from "./integrations/grokImagine.js";
import { toPanelJob, toPanelStatus } from "./simlab/panel-status.js";
import {
  CONFIDENCE,
  confidenceMetric,
  describeCommitments,
  measureProposal,
  proposeCommitments,
} from "./simlab/model-search.js";
import type { InputCommitment, ModelProposal } from "./simlab/model-search.js";
import { measureMolecule, proposeMolecules } from "./simlab/molecule-search.js";
import type { OffTarget } from "./simlab/molecule-search.js";
import {
  fetchChemblByStructure,
  fetchChemblCandidates,
  fetchChemblPotencySpread,
  fetchChemblPotencyAgainst,
  fetchChemblTarget,
} from "./labs/biomed.js";
import {
  installHint,
  runActivityModel,
  runMoleculeDrawings,
  runCheminfo,
  runGenerateAnalogues,
  runSimilarityBenchmark,
} from "./labs/lab-runner.js";
import type { ActivityModel, SimilarityRanking } from "./labs/lab-runner.js";
import { auditPoint, summariseAudit } from "./simlab/self-audit.js";
import type { AuditPoint } from "./simlab/self-audit.js";
import { describeGenerated, describePrediction, describeReach } from "./simlab/generated.js";
import { createFileCache } from "./labs/chembl-cache.js";
import { describeChemblStanding, problemFrom } from "./simlab/chembl-status.js";
import type { SourceFailure } from "./labs/source-failure.js";
import type { AssessedMolecule } from "./simlab/generated.js";
import type { ChemblCandidate } from "./labs/biomed.js";
import { runSimLabJob } from "./simlab/runner.js";
import type { SimLabProposal, SimLabProposer } from "./simlab/runner.js";
import type { SimLabMeasurement, SimLabNotMeasured } from "./simlab/types.js";
import type { SimLabCascadeStageRun, SimLabStageOutcome } from "./simlab/cascade.js";
import { seedSimLabTargets } from "./simlab/seed.js";
import { createStageRun } from "./simlab/stages.js";
import {
  SIMLAB_EVENTS,
  SIMLAB_GET,
  SIMLAB_LIST,
  SIMLAB_PAUSE,
  SIMLAB_RESUME,
  SIMLAB_START,
  SIMLAB_STOP,
} from "./simlab/types.js";
import type { SimLabPreset, SimLabStatus } from "./simlab/types.js";
import { createZipWriter } from "./integrations/zipWriter.js";
import { checkExternalSimulation } from "./integrations/simulationExternal.js";
import {
  boltz2DownloadWeights,
  boltz2WeightsStatus,
  listTargets as listLabTargets,
  probeLabs,
  registerManagedPython,
} from "./labs/lab-runner.js";
import { detectGpu, provisionGpuRuntime, readRuntimeState, removeGpuRuntime, runtimeDiskUsage } from "./labs/gpu-runtime.js";
import { gpuDetectReply } from "./labs/gpu-runtime-status.js";
import { readErrorBody, readJson, requestWithRetry } from "./integrations/http.js";
import { runSimulation } from "./simulation-manager.js";
import { buildCadSummary } from "./cad-engine.js";
import { clampRounded, inferPrimitive as inferPrimitiveOf, parseDimensions as parseDimensionsOf, parseJsonFromResponse } from "./labs/util.js";
import { effectiveResearchMode, researchOnline } from "./research.js";
import {
  browserReadPage,
  browserSearch,
  browserSearchAvailable,
  researchBrowserKind,
  setResearchBrowserHeaded,
  showResearchBrowser,
} from "./research-browser.js";
import { buildPrimitiveStl } from "./exports/stl.js";
import { buildBlueprintSpec, buildBlueprintSvg } from "./exports/blueprint.js";
import { buildExportFiles, type ExportKind, type ExportSource } from "./exports/bundle.js";
import { saveExportFiles } from "./export-save.js";
import { checkForUpdate } from "./updates.js";
import { toWebUrl } from "./shell.js";
import { detectConnections, resolveCandidate, testCandidate, type SetupCandidate } from "./setup.js";
import { ensureClaudeGateway, getClaudeSigninStatus } from "./integrations/claude-signin.js";
import { createDestinationGrants, fileToken, isInside, isRealPathInside, realPathInside, writablePathInside } from "./safe-paths.js";
import { assertHttpUrl, checkedHandler, checkPythonPath, IpcInputError } from "./ipc-validate.js";
import { checkScadSource, OPENSCAD_VERSION_TIMEOUT_MS, runOpenScad, withNodeOption } from "./exec-guards.js";

/**
 * SR-65: what a handler returns or throws goes to the renderer, which is never
 * shown a key. A reply can quote a server's answer, and a server can quote the
 * key it was sent, so every reply and error has the known keys replaced.
 */
const withoutSecrets =
  <E>(listener: (event: E, ...args: any[]) => unknown) =>
  (event: E, ...args: any[]): unknown => {
    let result: unknown;
    try {
      result = listener(event, ...args);
    } catch (error) {
      throw scrubSecretsDeep(error);
    }
    if (result && typeof (result as PromiseLike<unknown>).then === "function") {
      return Promise.resolve(result).then(scrubSecretsDeep, (error: unknown) => {
        throw scrubSecretsDeep(error);
      });
    }
    return scrubSecretsDeep(result);
  };

/**
 * The largest text the renderer may send in one field. A whole idea brief is
 * a few kilobytes; this leaves room for any real input while refusing a
 * payload that would bloat the database or stall the main process.
 */
export const MAX_IPC_STRING_LENGTH = 1_000_000;
/**
 * The most text one request may carry in all, so seven fields just under the
 * per-field limit (about 7 MB) are refused too. Binary data (a recorded
 * video) is not counted; media:save-video limits it itself.
 */
export const MAX_IPC_TOTAL_TEXT = 2_000_000;
const MAX_IPC_DEPTH = 32;

/** Throws when anything in a request is too large or too deeply nested to be real input. */
const assertReasonableIpcPayload = (
  channel: string,
  value: unknown,
  depth = 0,
  total = { text: 0 }
): void => {
  if (typeof value === "string") {
    if (value.length > MAX_IPC_STRING_LENGTH) {
      throw new IpcInputError(
        `Request to ${channel} is too large: a text field is over ${MAX_IPC_STRING_LENGTH.toLocaleString("en-US")} characters.`
      );
    }
    total.text += value.length;
    if (total.text > MAX_IPC_TOTAL_TEXT) {
      throw new IpcInputError(
        `Request to ${channel} is too large: its text adds up to over ${MAX_IPC_TOTAL_TEXT.toLocaleString("en-US")} characters.`
      );
    }
    return;
  }
  if (!value || typeof value !== "object" || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return;
  if (depth >= MAX_IPC_DEPTH) throw new IpcInputError(`Request to ${channel} is too large: nested too deeply.`);
  for (const [key, item] of Array.isArray(value) ? value.entries() : Object.entries(value)) {
    if (typeof key === "string") assertReasonableIpcPayload(channel, key, depth + 1, total);
    assertReasonableIpcPayload(channel, item, depth + 1, total);
  }
};

// The event type, taken from whichever ipcMain this is built with: the web
// build's shim has no Electron namespace, so Electron.IpcMainInvokeEvent does
// not compile there.
type IpcInvokeEvent = Parameters<Parameters<typeof electronIpcMain.handle>[1]>[0];

/**
 * ipcMain, with every request checked before its handler sees it. Both branches
 * of this work wrote such a wrapper, each checking something the other did not,
 * so this one does all three: the payload is capped first, then the arguments
 * are checked against the channel's rule in ipc-validate.ts (a channel with no
 * rule fails at registration), and the reply and any error carry no key (SR-65).
 */
const ipcMain = {
  handle: (
    channel: string,
    handler: (event: IpcInvokeEvent, ...args: any[]) => unknown
  ) =>
    electronIpcMain.handle(
      channel,
      /*
       * The channel's own rule first, so a field that is too long, missing or
       * of the wrong type is named exactly, then the cap on the request as a
       * whole, which catches what no field rule covers: the text of every field
       * added up, and a structure nested too deeply. checkedHandler marks the
       * function it returns with the channel, which is what proves every
       * channel is registered through here, so it wraps the registration
       * rather than being called inside it.
       */
      checkedHandler(
        channel,
        withoutSecrets((event: IpcInvokeEvent, ...args: unknown[]) => {
          assertReasonableIpcPayload(channel, args);
          return handler(event, ...args);
        })
      )
    ),
};

/** The largest recorded video the renderer may save. A simulation timelapse is a few megabytes. */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

/**
 * The bytes of a video from the renderer: an ArrayBuffer (what it sends) or a
 * typed array, or the same bytes as base64 text. Anything else, including a
 * number that Uint8Array would turn into that many zero bytes, is refused.
 */
const readVideoBytes = (data: unknown): Buffer => {
  let bytes: Buffer | null = null;
  if (data instanceof ArrayBuffer) bytes = Buffer.from(new Uint8Array(data));
  else if (ArrayBuffer.isView(data)) bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  else if (typeof data === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(data) && data.length % 4 === 0) {
    bytes = Buffer.from(data, "base64");
  }
  if (!bytes || bytes.length === 0) {
    throw new Error("The video must be sent as its bytes (an ArrayBuffer, or base64 text).");
  }
  if (bytes.length > MAX_VIDEO_BYTES) {
    throw new Error(`The video is too large: over ${MAX_VIDEO_BYTES / 1024 / 1024} MB.`);
  }
  return bytes;
};

/** The statuses the pipeline records for a finished run (pipeline.ts). */
const RUN_STATUSES: unknown[] = ["completed", "cancelled", "failed"];

/** Settings held as text; anything else sent for one is refused by name. */
const CONFIG_TEXT_FIELDS = [
  "anthropicApiKey", "anthropicModel", "codexModel", "geminiApiKey", "imageBaseUrl",
  "meridianBaseUrl", "meridianModel", "nanoBananaBin", "nanoBananaModel", "omnirouteApiKey",
  "omnirouteBaseUrl", "omnirouteModel", "openaiApiKey", "openaiImageModel", "openaiModel",
  "patentApiKey", "patentBaseUrl", "searchApiKey", "simulationApiKey", "simulationBaseUrl",
  "simulationExternalProviderId", "simulationModel", "simulationParameterFocus",
  "simulationParameterRanges", "trellisApiKey", "trellisBaseUrl", "trellisHfToken", "trellisModel",
] as const;

/** Every setting is text, a number or true/false; say which one is not, instead of failing inside. */
const assertConfigValueTypes = (config: Record<string, unknown>) => {
  for (const [field, value] of Object.entries(config)) {
    if (value === undefined || value === null) continue;
    if ((CONFIG_TEXT_FIELDS as readonly string[]).includes(field) && typeof value !== "string") {
      throw new Error(`The setting ${field} must be text.`);
    }
    if (!["string", "number", "boolean"].includes(typeof value)) {
      throw new Error(`The setting ${field} must be text, a number or true/false.`);
    }
  }
};

const DECISION_STATUSES: unknown[] = ["approved", "hold", "rejected", "needs-review"];
const EXPERIMENT_STATUSES: unknown[] = ["planned", "running", "passed", "failed"];

const DRAFT_FIELDS = ["title", "summary", "description", "constraints", "assumptions", "targetUsers", "environment"] as const;
const PARSED_TEXT_FIELDS = ["title", "summary"] as const;
const PARSED_LIST_FIELDS = ["constraints", "assumptions", "targetUsers", "environment", "risks"] as const;

/** A draft from the renderer: an object whose seven fields are text. Anything else is refused. */
const readDraftInput = (input: unknown): DraftInput => {
  const record = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  const wrong = record ? DRAFT_FIELDS.filter((field) => record[field] !== undefined && typeof record[field] !== "string") : [];
  if (!record || wrong.length > 0) {
    throw new Error(`A draft must be an object whose fields are text${wrong.length ? ` (not: ${wrong.join(", ")})` : ""}.`);
  }
  return Object.fromEntries(DRAFT_FIELDS.map((field) => [field, (record[field] as string | undefined) ?? ""])) as DraftInput;
};

/** A parsed idea from the renderer: title and summary as text, the rest as lists of text. */
const readParsedIdeaInput = (input: unknown): ParsedIdeaInput => {
  const record = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  const wrong = record
    ? [
        ...PARSED_TEXT_FIELDS.filter((field) => record[field] !== undefined && typeof record[field] !== "string"),
        ...PARSED_LIST_FIELDS.filter(
          (field) =>
            record[field] !== undefined &&
            !(Array.isArray(record[field]) && (record[field] as unknown[]).every((item) => typeof item === "string"))
        ),
      ]
    : [];
  if (!record || wrong.length > 0) {
    throw new Error(
      `A parsed idea must have text for title and summary and lists of text for the rest${wrong.length ? ` (not: ${wrong.join(", ")})` : ""}.`
    );
  }
  return {
    ...Object.fromEntries(PARSED_TEXT_FIELDS.map((field) => [field, (record[field] as string | undefined) ?? ""])),
    ...Object.fromEntries(PARSED_LIST_FIELDS.map((field) => [field, (record[field] as string[] | undefined) ?? []])),
  } as ParsedIdeaInput;
};

/** True when target is root itself or inside it, by path segments, not by string prefix. */
const isInsideDirectory = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return relative === "" || (!!relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

/**
 * The one place a file name built from renderer input becomes a path. The
 * resolved path must stay inside root, by path segments and by real path (so
 * a symlinked folder cannot lead out), and must not be a symbolic link that a
 * write would follow to somewhere else.
 */
export const confinedPath = (root: string, fileName: string) => {
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, fileName);
  if (target === resolvedRoot || !isInsideDirectory(resolvedRoot, target)) {
    throw new Error(`Refusing to write outside ${resolvedRoot}.`);
  }
  const realRoot = fs.existsSync(resolvedRoot) ? fs.realpathSync(resolvedRoot) : resolvedRoot;
  let existing = path.dirname(target);
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
  if (!isInsideDirectory(realRoot, fs.realpathSync(existing))) {
    throw new Error(`Refusing to write outside ${resolvedRoot}.`);
  }
  let isLink = false;
  try {
    isLink = fs.lstatSync(target).isSymbolicLink();
  } catch {
    isLink = false; // nothing there yet
  }
  if (isLink) throw new Error(`Refusing to write through a symbolic link at ${target}.`);
  return target;
};

/** Only an ordinary web address may be handed to the system to open (the rule lives in shell.ts). */
const assertWebUrl = (target: unknown, what: string) => {
  const url = toWebUrl(target);
  if (!url) throw new Error(`${what} must be an http(s) address.`);
  return url;
};

export type IpcHooks = {
  /** Desktop app: every analysis update, for the taskbar and notifications. */
  onAnalysisStatus?: (payload: AnalysisStatusPayload) => void;
};

export const registerIpcHandlers = (db: Database.Database, hooks: IpcHooks = {}) => {
  // Nothing can be running yet, so anything still marked as running was cut off last time.
  try {
    failInterruptedJobs(db);
  } catch {
    // Older databases without the jobs table: nothing to tidy.
  }
  // Separately, so that a database without one table still gets the other
  // tidied. A lab run cut off mid-flight would otherwise stay "running" for
  // ever, and a run in that state can never be picked back up.
  try {
    markInterruptedSimLabRunsResumable(db);
  } catch {
    // Older databases from before migration 14: no lab runs to tidy.
  }
  const activeJobs = new Map<string, { cancelled: boolean; controller: AbortController }>();
  // Places the person chose in the export dialog this session. A bundle is
  // written only there or to the app's own folder, never to a path the
  // renderer made up, which could otherwise overwrite any file.
  const pickedExportDestinations = new Set<string>();

  /**
   * Ids from the renderer end up in file names. Accept only a project and a
   * job that exist and belong together: real ids are UUIDs made here, so
   * nothing with "..", a separator or a drive letter can pass.
   */
  const requireProjectJob = (projectId: unknown, jobId: unknown) => {
    if (typeof projectId !== "string" || !projectId || typeof jobId !== "string" || !jobId) {
      throw new Error("Project and job id are required, as text.");
    }
    const job = getJobById(db, jobId);
    if (!job || job.projectId !== projectId) {
      throw new Error("Unknown project or job.");
    }
    return { projectId, jobId };
  };
  const emitAnalysisStatus = (unscrubbed: AnalysisStatusPayload) => {
    // SR-65: a status line can quote a server's error; it goes to the renderer
    // and to notifications.
    const payload = scrubSecretsDeep(unscrubbed);
    BrowserWindow.getAllWindows().forEach((window) => {
      window.webContents.send("analysis:status", payload);
    });
    try {
      hooks.onAnalysisStatus?.(payload);
    } catch {
      // A taskbar or notification problem must never disturb an analysis.
    }
  };

  // SR-34: every output path below goes through writablePathInside, which
  // checks with links followed that it is inside userData (or inside the
  // folder the person picked) and only then creates the folder.
  const userDataDir = () => app.getPath("userData");
  const mediaDir = () => path.join(userDataDir(), "media");

  const createLog = (stage: string, status: string, message: string): JobLogEntry => ({
    timestamp: new Date().toISOString(),
    stage,
    status,
    message,
  });

  const loadParsedIdeaInput = (projectId: string) => {
    const parsed = getParsedIdea(db, projectId);
    if (!parsed) {
      return null;
    }
    const {
      title,
      summary,
      constraints,
      assumptions,
      targetUsers,
      environment,
      risks,
    } = parsed;
    return {
      title,
      summary,
      constraints,
      assumptions,
      targetUsers,
      environment,
      risks,
    };
  };

  const buildAssumptionMapFallback = (
    assumptions: string[],
    evidenceHits: EvidenceHit[]
  ): AssumptionMapEntry[] => {
    const tokenize = (value: string) =>
      value
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
    const scoreEvidence = (assumption: string, hit: EvidenceHit) => {
      const assumptionTokens = new Set(tokenize(assumption));
      const hitTokens = tokenize(`${hit.title} ${hit.snippet ?? ""}`);
      let score = 0;
      hitTokens.forEach((token) => {
        if (assumptionTokens.has(token)) {
          score += 1;
        }
      });
      return score;
    };
    const classifyImpact = (assumption: string): AssumptionMapEntry["impact"] => {
      if (/safety|regulatory|compliance|medical|bio|patent|legal/i.test(assumption)) {
        return "high";
      }
      if (/cost|budget|supply|manufactur|material|performance|thermal/i.test(assumption)) {
        return "medium";
      }
      return "low";
    };
    return assumptions.slice(0, 6).map((assumption) => {
      const ranked = [...evidenceHits]
        .map((hit) => ({ hit, score: scoreEvidence(assumption, hit) }))
        .sort((a, b) => b.score - a.score)
        .filter((item) => item.score > 0)
        .slice(0, 2);
      const evidenceIds = ranked.map((item) => item.hit.id);
      const confidence = evidenceIds.length ? Math.min(85, 55 + evidenceIds.length * 12) : 30;
      return {
        assumption,
        impact: classifyImpact(assumption),
        confidence,
        evidenceIds,
        mitigation: `Validate "${assumption}" via targeted experiment and supplier confirmation.`,
      };
    });
  };

  const buildFallbackSvg = (title: string, summary: string) => {
    const safeTitle = title.replace(/[<>]/g, "");
    const safeSummary = summary.replace(/[<>]/g, "");
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="768">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f1b2a"/>
      <stop offset="100%" stop-color="#0c3b35"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <circle cx="760" cy="220" r="140" fill="rgba(15, 109, 95, 0.35)"/>
  <circle cx="240" cy="520" r="180" fill="rgba(38, 110, 201, 0.2)"/>
  <text x="80" y="140" font-family="Segoe UI, sans-serif" font-size="36" fill="#e7f2ef">
    ${safeTitle || "Forge Concept"}
  </text>
  <text x="80" y="200" font-family="Segoe UI, sans-serif" font-size="18" fill="#b7c7d0">
    ${safeSummary.slice(0, 120)}
  </text>
  <text x="80" y="680" font-family="Segoe UI, sans-serif" font-size="16" fill="#9fb5c1">
    Generated offline fallback visual
  </text>
</svg>`;
  };

  // The shape helpers, keyed by project: one read of the parsed idea each, as before.
  const inferPrimitive = (projectId: string) => inferPrimitiveOf(getParsedIdea(db, projectId));

  const parseDimensions = (projectId: string) => parseDimensionsOf(getParsedIdea(db, projectId));

  const wrapText = (text: string, maxLen: number) => {
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      if ((current + " " + word).trim().length > maxLen) {
        if (current) {
          lines.push(current.trim());
        }
        current = word;
      } else {
        current = `${current} ${word}`.trim();
      }
    }
    if (current) {
      lines.push(current.trim());
    }
    return lines;
  };

  const buildSimulationInfographicSvg = (input: {
    title: string;
    summary: string;
    confidence: number;
    recommendedPath?: string;
    findings: string[];
    actionPlan?: string[];
    parameterSweep?: string[];
    attempts?: { label: string; viability: number }[];
  }) => {
    const sanitize = (value: string) =>
      value.replace(/[<>]/g, "").replace(/&/g, "and");
    const summaryLines = wrapText(sanitize(input.summary || ""), 84).slice(0, 5);
    const findings = (input.findings ?? []).slice(0, 3).map(sanitize);
    const actionPlan = (input.actionPlan ?? []).slice(0, 5).map(sanitize);
    const parameterSweep = (input.parameterSweep ?? []).slice(0, 4).map(sanitize);
    const attempts = (input.attempts ?? []).slice(0, 4).map((item) => ({
      label: sanitize(item.label),
      viability: Math.max(0, Math.min(100, Math.round(item.viability))),
    }));
    const recommended = input.recommendedPath ? sanitize(input.recommendedPath) : "";
    const confidence = Math.max(0, Math.min(100, Math.round(input.confidence)));
    const confidenceWidth = Math.round((880 * confidence) / 100);
    const summaryText = summaryLines
      .map((line, index) => `<tspan x="60" dy="${index === 0 ? 0 : 22}">${line}</tspan>`)
      .join("");
    const findingsText = findings
      .map(
        (line, index) =>
          `<tspan x="60" dy="${index === 0 ? 0 : 20}">• ${line}</tspan>`
      )
      .join("");
    const actionText = actionPlan
      .map(
        (line, index) =>
          `<tspan x="60" dy="${index === 0 ? 0 : 20}">${index + 1}. ${line}</tspan>`
      )
      .join("");
    const sweepText = parameterSweep
      .map(
        (line, index) =>
          `<tspan x="700" dy="${index === 0 ? 0 : 20}">• ${line}</tspan>`
      )
      .join("");
    const attemptsText = attempts
      .map((item, index) => {
        const barWidth = Math.round((240 * item.viability) / 100);
        const y = 600 + index * 40;
        return `
  <text x="700" y="${y + 12}" font-family="Segoe UI, sans-serif" font-size="13" fill="#c9d5df">${item.label}</text>
  <rect x="700" y="${y + 18}" width="240" height="8" rx="4" fill="rgba(255,255,255,0.08)"/>
  <rect x="700" y="${y + 18}" width="${barWidth}" height="8" rx="4" fill="#4ac1cf"/>`;
      })
      .join("");

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="820">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0c1c2a"/>
      <stop offset="100%" stop-color="#0a2a34"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <text x="60" y="70" font-family="Segoe UI, sans-serif" font-size="28" fill="#e8f1f6">
    Simulation Infographic
  </text>
  <text x="60" y="108" font-family="Segoe UI, sans-serif" font-size="16" fill="#9fb5c1">
    ${sanitize(input.title)}
  </text>

  <text x="60" y="155" font-family="Segoe UI, sans-serif" font-size="14" fill="#9fb5c1">
    Summary
  </text>
  <text x="60" y="178" font-family="Segoe UI, sans-serif" font-size="15" fill="#c9d5df">
    ${summaryText}
  </text>

  <text x="60" y="300" font-family="Segoe UI, sans-serif" font-size="14" fill="#9fb5c1">
    Confidence
  </text>
  <rect x="60" y="316" width="880" height="14" rx="7" fill="rgba(255,255,255,0.08)"/>
  <rect x="60" y="316" width="${confidenceWidth}" height="14" rx="7" fill="#4ac1cf"/>
  <text x="960" y="327" font-family="Segoe UI, sans-serif" font-size="14" fill="#c9d5df">
    ${confidence}/100
  </text>

  <text x="60" y="380" font-family="Segoe UI, sans-serif" font-size="14" fill="#9fb5c1">
    Key findings
  </text>
  <text x="60" y="402" font-family="Segoe UI, sans-serif" font-size="14" fill="#c9d5df">
    ${findingsText || `<tspan x="60" dy="0">• No findings captured.</tspan>`}
  </text>

  <text x="60" y="500" font-family="Segoe UI, sans-serif" font-size="14" fill="#9fb5c1">
    Action plan
  </text>
  <text x="60" y="522" font-family="Segoe UI, sans-serif" font-size="14" fill="#c9d5df">
    ${actionText || `<tspan x="60" dy="0">1. Define a staged validation plan.</tspan>`}
  </text>

  <text x="700" y="380" font-family="Segoe UI, sans-serif" font-size="14" fill="#9fb5c1">
    Parameter sweep
  </text>
  <text x="700" y="402" font-family="Segoe UI, sans-serif" font-size="13" fill="#c9d5df">
    ${sweepText || `<tspan x="700" dy="0">• No parameter sweep captured.</tspan>`}
  </text>

  <text x="700" y="560" font-family="Segoe UI, sans-serif" font-size="14" fill="#9fb5c1">
    Top attempts
  </text>
  ${attemptsText}

  ${
    recommended
      ? `<text x="60" y="720" font-family="Segoe UI, sans-serif" font-size="12" fill="#9fb5c1">Recommended path:</text>
         <text x="60" y="740" font-family="Segoe UI, sans-serif" font-size="13" fill="#c9d5df">${sanitize(
           recommended.slice(0, 200)
         )}</text>`
      : ""
  }
</svg>`;
  };

  const getOpenScadInfo = () => {
    const result = runOpenScad(["--version"], { timeoutMs: OPENSCAD_VERSION_TIMEOUT_MS });
    if (result.ok) {
      const output = `${result.stdout}${result.stderr}`.trim();
      return { available: true, version: output || "OpenSCAD detected" };
    }
    const error =
      result.error instanceof Error ? result.error.message : (result.stderr ?? "").trim();
    return { available: false, error: error || "OpenSCAD not found" };
  };

  const generateBlueprintSpecWithAI = async (
    projectId: string,
    dims: { width: number; height: number; depth: number; unit: string },
    primitive: string,
    context?: {
      summary?: string;
      recommendedPath?: string;
      materials?: string[];
    }
  ) => {
    const parsed = getParsedIdea(db, projectId);
    const config = loadConfig();
    const llm = resolveLlm(config);
    if (!llm || !parsed) {
      return null;
    }
    const client = createLLMClient({
      provider: llm.provider,
      apiKey: llm.apiKey,
      model: llm.model,
      baseUrl: llm.baseUrl,
    });
    const materialText = context?.materials?.length
      ? `Materials/BOM hints: ${context.materials.join(", ")}`
      : "";
    const recommendedPath = context?.recommendedPath
      ? `Recommended path: ${context.recommendedPath}`
      : "";
    const prompt = `You are a mechanical design assistant. Output only strict JSON with this schema:
{
  "title": string,
  "dimensions": {"width": number, "height": number, "depth": number, "unit": "mm"},
  "primitive": "box" | "cylinder" | "sphere" | "plate",
  "callouts": string[],
  "notes": string[]
}
Use the idea summary and constraints below. Keep callouts and notes concise.
Idea title: ${parsed.title}
Summary: ${context?.summary ?? parsed.summary}
Constraints: ${(parsed.constraints ?? []).join(", ") || "none"}
Base dimensions (mm): ${dims.width} x ${dims.height} x ${dims.depth}
Suggested primitive: ${primitive}
${recommendedPath}
${materialText}`;
    const response = await client.chat([
      {
        role: "system",
        content: "Return JSON only. Do not include markdown or commentary.",
      },
      { role: "user", content: prompt },
    ]);
    try {
      const parsedJson = parseJsonFromResponse<{
        title?: string;
        dimensions?: { width?: number; height?: number; depth?: number; unit?: string };
        primitive?: string;
        callouts?: string[];
        notes?: string[];
      }>(response);
      const safe = buildBlueprintSpec({
        title: parsedJson.title ?? parsed.title,
        dimensions: {
          width: parsedJson.dimensions?.width ?? dims.width,
          height: parsedJson.dimensions?.height ?? dims.height,
          depth: parsedJson.dimensions?.depth ?? dims.depth,
          unit: "mm",
        },
        primitive: parsedJson.primitive ?? primitive,
        callouts: parsedJson.callouts ?? [],
        notes: parsedJson.notes ?? [],
      });
      return safe;
    } catch {
      return null;
    }
  };

  const generateScadWithAI = async (
    projectId: string,
    dims: { width: number; height: number; depth: number; unit: string },
    primitive: string
  ) => {
    const parsed = getParsedIdea(db, projectId);
    const config = loadConfig();
    const llm = resolveLlm(config);
    if (!llm || !parsed) {
      return null;
    }
    const client = createLLMClient({
      provider: llm.provider,
      apiKey: llm.apiKey,
      model: llm.model,
      baseUrl: llm.baseUrl,
    });
    const prompt = `You are generating OpenSCAD for a prototype. Return ONLY OpenSCAD code, no markdown.
Idea: ${parsed.title}
Summary: ${parsed.summary}
Constraints: ${(parsed.constraints ?? []).join(", ") || "none"}
Primitive hint: ${primitive}
Dimensions (mm): width=${dims.width}, height=${dims.height}, depth=${dims.depth}
Keep code short and parametric. Use mm units.`;
    const response = await client.chat([
      { role: "system", content: "Return only OpenSCAD code." },
      { role: "user", content: prompt },
    ]);
    const cleaned = response
      .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-z]*\n?/i, "").replace(/```$/, ""))
      .trim();
    if (!cleaned) {
      return null;
    }
    // The source can be chosen by a compromised renderer (through the parsed
    // idea, or an LLM address it set). Source that reads other files is not
    // run; the caller falls back to the app's own primitive (SR-58).
    try {
      return checkScadSource(cleaned);
    } catch (error) {
      console.warn("[openscad] generated source refused:", error instanceof Error ? error.message : error);
      return null;
    }
  };

  const escapeHtml = (value: unknown) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const pdfCsp =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

  const renderPdf = async (html: string) => {
    const pdfWindow = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    pdfWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    pdfWindow.webContents.on("will-navigate", (event) => event.preventDefault());
    try {
      await pdfWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      return await pdfWindow.webContents.printToPDF({ printBackground: true });
    } finally {
      if (!pdfWindow.isDestroyed()) pdfWindow.close();
    }
  };

  const buildJobPdfBuffer = async (jobId: string) => {
    const job = getJobById(db, jobId);
    if (!job) {
      throw new Error("Job not found");
    }

    const logRows = job.logs
      .map(
        (log) =>
          `<tr><td>${escapeHtml(new Date(log.timestamp).toLocaleString())}</td><td>${escapeHtml(
            log.stage
          )}</td><td>${escapeHtml(log.status)}</td><td>${escapeHtml(log.message)}</td></tr>`
      )
      .join("");
    const html = `
      <html>
        <head>
          <meta charset="utf-8" />
          <meta http-equiv="Content-Security-Policy" content="${pdfCsp}" />
          <style>
            body { font-family: Arial, sans-serif; margin: 24px; }
            h1 { font-size: 20px; }
            table { width: 100%; border-collapse: collapse; margin-top: 12px; }
            th, td { border: 1px solid #ccc; padding: 6px 8px; font-size: 12px; }
            th { background: #f2f2f2; text-align: left; }
          </style>
        </head>
        <body>
          <h1>Forge Run ${escapeHtml(job.id.slice(0, 8))}</h1>
          <p>Status: ${escapeHtml(job.status)}</p>
          <p>Started: ${escapeHtml(new Date(job.startedAt).toLocaleString())}</p>
          <p>Ended: ${escapeHtml(
            job.endedAt ? new Date(job.endedAt).toLocaleString() : "In progress"
          )}</p>
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Stage</th>
                <th>Status</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              ${logRows || "<tr><td colspan=\"4\">No logs recorded.</td></tr>"}
            </tbody>
          </table>
        </body>
      </html>`;

    return renderPdf(html);
  };

  const buildExecutivePdfBuffer = async (jobId: string) => {
    const report = getReportByJob(db, jobId);
    if (!report) {
      throw new Error("Report not found");
    }
    const payload = report.payload;
    const verdict =
      payload.decision?.verdict ??
      (payload.scorecard.overall >= 75
        ? "Go"
        : payload.scorecard.overall >= 55
          ? "Hold"
          : "No-go");
    const confidence =
      payload.decision?.confidence ?? payload.simulation?.confidence ?? payload.scorecard.overall;
    const summary = payload.executiveBrief?.verdictSummary ?? payload.summary;
    const topRisk = payload.risks?.[0] ?? "No major risks flagged.";
    const nextStep =
      payload.decision?.nextSteps?.[0] ??
      payload.prototypePlan?.[0] ??
      "Define the next validation step.";
    const evidenceCount = payload.evidence?.count ?? 0;
    const simConfidence = payload.simulation?.confidence ?? null;
    const budget = payload.buildBudget;
    const goToMarket = payload.goToMarket;
    const pricing = payload.pricingStrategy;
    const revenue = payload.revenueModel;
    const operations = payload.operationsPlan;
    const budgetRange = budget
      ? `${budget.currency ?? "USD"} ${Math.round(budget.low ?? 0).toLocaleString()} - ${Math.round(
          budget.high ?? 0
        ).toLocaleString()}`
      : "TBD";
    const timelineRows = (payload.buildTimeline ?? [])
      .slice(0, 6)
      .map(
        (item) =>
          `<tr><td>${escapeHtml(item.label)}</td><td>${escapeHtml(
            item.durationWeeks ?? "TBD"
          )} wk</td><td>${
            item.critical ? "Critical" : "Standard"
          }</td></tr>`
      )
      .join("");
    const actionRows = (payload.decision?.nextSteps ?? payload.prototypePlan ?? [])
      .slice(0, 6)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const goToMarketSegments = (goToMarket?.targetSegments ?? [])
      .slice(0, 4)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const goToMarketChannels = (goToMarket?.channels ?? [])
      .slice(0, 4)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const pricingTiers = (pricing?.tiers ?? [])
      .slice(0, 4)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const revenueStreams = (revenue?.streams ?? [])
      .slice(0, 4)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const opsManufacturing = (operations?.manufacturing ?? [])
      .slice(0, 3)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const opsQa = (operations?.qa ?? [])
      .slice(0, 3)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const html = `
      <html>
        <head>
          <meta charset="utf-8" />
          <meta http-equiv="Content-Security-Policy" content="${pdfCsp}" />
          <style>
            body { font-family: Arial, sans-serif; margin: 28px; color: #111827; }
            h1 { font-size: 20px; margin: 0 0 8px; }
            h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.12em; margin: 18px 0 8px; color: #4b5563; }
            p { margin: 6px 0; font-size: 12px; }
            .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 12px; }
            .card { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; background: #f9fafb; }
            .card strong { display: block; font-size: 16px; margin-top: 4px; }
            .muted { color: #6b7280; font-size: 11px; }
            table { width: 100%; border-collapse: collapse; margin-top: 8px; }
            th, td { border: 1px solid #e5e7eb; padding: 6px 8px; font-size: 11px; text-align: left; }
            th { background: #f3f4f6; }
            ul { margin: 8px 0 0 18px; padding: 0; font-size: 11px; }
          </style>
        </head>
        <body>
          <h1>Forge Executive Brief</h1>
          <p class="muted">Run ${escapeHtml(report.jobId.slice(0, 8))} • ${escapeHtml(
            new Date(report.payload.generatedAt).toLocaleString()
          )}</p>
          <p><strong>Verdict:</strong> ${escapeHtml(verdict)} • <strong>Confidence:</strong> ${escapeHtml(
            confidence
          )}%</p>
          <p>${escapeHtml(summary)}</p>
          <div class="grid">
            <div class="card">
              <span class="muted">Score</span>
              <strong>${escapeHtml(payload.scorecard.overall)}/100</strong>
              <span class="muted">Evidence: ${escapeHtml(evidenceCount)} hits</span>
            </div>
            <div class="card">
              <span class="muted">Top risk</span>
              <strong>${escapeHtml(topRisk)}</strong>
              <span class="muted">Simulation: ${escapeHtml(simConfidence ?? "N/A")}%</span>
            </div>
            <div class="card">
              <span class="muted">Next action</span>
              <strong>${escapeHtml(nextStep)}</strong>
              <span class="muted">Budget: ${escapeHtml(budgetRange)}</span>
            </div>
          </div>
          <h2>Mission timeline</h2>
          <table>
            <thead>
              <tr><th>Milestone</th><th>Duration</th><th>Priority</th></tr>
            </thead>
            <tbody>
              ${timelineRows || "<tr><td colspan=\"3\">No build timeline available.</td></tr>"}
            </tbody>
          </table>
          <h2>Go-to-market</h2>
          <div class="grid">
            <div class="card">
              <span class="muted">Positioning</span>
              <p>${escapeHtml(goToMarket?.positioning ?? "TBD")}</p>
              <span class="muted">Target segments</span>
              <ul>${goToMarketSegments || "<li>TBD</li>"}</ul>
            </div>
            <div class="card">
              <span class="muted">Channels</span>
              <ul>${goToMarketChannels || "<li>TBD</li>"}</ul>
              <span class="muted">Success metrics</span>
              <ul>${
                (goToMarket?.successMetrics ?? [])
                  .slice(0, 3)
                  .map((item) => `<li>${escapeHtml(item)}</li>`)
                  .join("") || "<li>TBD</li>"
              }</ul>
            </div>
          </div>
          <h2>Pricing & operations</h2>
          <div class="grid">
            <div class="card">
              <span class="muted">Pricing model</span>
              <p>${escapeHtml(pricing?.model ?? "TBD")}</p>
              <span class="muted">Pricing tiers</span>
              <ul>${pricingTiers || "<li>TBD</li>"}</ul>
              <span class="muted">Revenue streams</span>
              <ul>${revenueStreams || "<li>TBD</li>"}</ul>
            </div>
            <div class="card">
              <span class="muted">Manufacturing</span>
              <ul>${opsManufacturing || "<li>TBD</li>"}</ul>
              <span class="muted">QA</span>
              <ul>${opsQa || "<li>TBD</li>"}</ul>
            </div>
          </div>
          <h2>Immediate actions</h2>
          <ul>
            ${actionRows || "<li>No actions captured.</li>"}
          </ul>
        </body>
      </html>`;
    return renderPdf(html);
  };

  const buildPitchPackPdfBuffer = async (jobId: string) => {
    const report = getReportByJob(db, jobId);
    if (!report) {
      throw new Error("Report not found");
    }
    const payload = report.payload;
    const budget = payload.buildBudget;
    const fundingLow = payload.executiveBrief?.fundingAsk?.low ?? budget?.low ?? 0;
    const fundingHigh = payload.executiveBrief?.fundingAsk?.high ?? budget?.high ?? 0;
    const currency = payload.executiveBrief?.fundingAsk?.currency ?? budget?.currency ?? "USD";
    const timelineRows = (payload.buildTimeline ?? [])
      .slice(0, 6)
      .map(
        (item) =>
          `<tr><td>${escapeHtml(item.label)}</td><td>${escapeHtml(
            item.durationWeeks ?? "TBD"
          )} wk</td><td>${
            item.critical ? "Critical" : "Standard"
          }</td></tr>`
      )
      .join("");
    const riskRows = (payload.risks ?? [])
      .slice(0, 5)
      .map((risk) => `<li>${escapeHtml(risk)}</li>`)
      .join("");
    const complianceRows = (payload.complianceChecklist ?? [])
      .slice(0, 6)
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    const scenario = payload.scenarioAnalysis;
    const goToMarket = payload.goToMarket;
    const pricing = payload.pricingStrategy;
    const revenue = payload.revenueModel;
    const html = `
      <html>
        <head>
          <meta charset="utf-8" />
          <meta http-equiv="Content-Security-Policy" content="${pdfCsp}" />
          <style>
            body { font-family: Arial, sans-serif; margin: 28px; color: #111; }
            h1, h2 { margin: 0 0 8px; }
            h2 { margin-top: 20px; font-size: 16px; }
            .kicker { text-transform: uppercase; letter-spacing: 0.2em; font-size: 10px; color: #666; }
            .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
            .card { border: 1px solid #ddd; border-radius: 10px; padding: 12px; }
            table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
            th, td { border: 1px solid #ddd; padding: 6px 8px; text-align: left; }
            ul { padding-left: 18px; margin: 6px 0 0; }
          </style>
        </head>
        <body>
          <div class="kicker">Forge pitch pack</div>
          <h1>${escapeHtml(payload.decision?.verdict ?? "Decision pending")} • ${escapeHtml(
            payload.scorecard.overall
          )}/100</h1>
          <p>${escapeHtml(payload.executiveBrief?.verdictSummary ?? payload.summary)}</p>
          <div class="grid">
            <div class="card">
              <h2>Funding ask</h2>
              <p>${escapeHtml(currency)} ${escapeHtml(
                Math.round(fundingLow).toLocaleString()
              )} – ${escapeHtml(Math.round(fundingHigh).toLocaleString())}</p>
              <p>Prototype plan: ${escapeHtml(
                payload.prototypePlan?.slice(0, 2).join(" • ") ?? ""
              )}</p>
            </div>
            <div class="card">
              <h2>Competitive intel</h2>
              <ul>
                ${(payload.competitiveIntel?.players ?? [])
                  .slice(0, 4)
                  .map((item) => `<li>${escapeHtml(item)}</li>`)
                  .join("")}
              </ul>
            </div>
          </div>
          <div class="grid" style="margin-top:16px;">
            <div class="card">
              <h2>Go-to-market</h2>
              <p>${escapeHtml(goToMarket?.positioning ?? "Positioning TBD")}</p>
              <ul>
                ${(goToMarket?.targetSegments ?? [])
                  .slice(0, 4)
                  .map((item) => `<li>${escapeHtml(item)}</li>`)
                  .join("")}
              </ul>
              <ul>
                ${(goToMarket?.channels ?? [])
                  .slice(0, 3)
                  .map((item) => `<li>${escapeHtml(item)}</li>`)
                  .join("")}
              </ul>
            </div>
            <div class="card">
              <h2>Pricing & revenue</h2>
              <p>${escapeHtml(pricing?.model ?? "Pricing model TBD")}</p>
              <ul>
                ${(pricing?.tiers ?? [])
                  .slice(0, 4)
                  .map((item) => `<li>${escapeHtml(item)}</li>`)
                  .join("")}
              </ul>
              <ul>
                ${(revenue?.streams ?? [])
                  .slice(0, 3)
                  .map((item) => `<li>${escapeHtml(item)}</li>`)
                  .join("")}
              </ul>
            </div>
          </div>
          <div class="card" style="margin-top:16px;">
            <h2>Milestones</h2>
            <table>
              <thead><tr><th>Stage</th><th>Duration</th><th>Critical</th></tr></thead>
              <tbody>${timelineRows || "<tr><td colspan=\"3\">No timeline yet.</td></tr>"}</tbody>
            </table>
          </div>
          <div class="grid" style="margin-top:16px;">
            <div class="card">
              <h2>Risk map</h2>
              <ul>${riskRows || "<li>No major risks flagged.</li>"}</ul>
            </div>
            <div class="card">
              <h2>Compliance gates</h2>
              <ul>${complianceRows || "<li>No compliance checklist yet.</li>"}</ul>
            </div>
          </div>
          <div class="card" style="margin-top:16px;">
            <h2>Scenario analysis</h2>
            <p><strong>Best:</strong> ${escapeHtml(scenario?.bestCase ?? "TBD")}</p>
            <p><strong>Expected:</strong> ${escapeHtml(
              scenario?.expectedCase ?? "TBD"
            )}</p>
            <p><strong>Worst:</strong> ${escapeHtml(scenario?.worstCase ?? "TBD")}</p>
          </div>
        </body>
      </html>`;
    return renderPdf(html);
  };

  const safeFileName = (value: string, fallback: string) => {
    const sanitized = value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    return sanitized || fallback;
  };

  const exportCompliancePackInternal = async (projectId: string, jobId: string) => {
    const report = getReportByJob(db, jobId);
    if (!report) {
      throw new Error("Report not found");
    }
    const job = getJobById(db, jobId);
    const decisions = listDecisionLog(db, projectId, jobId);
    const experiments = listExperiments(db, projectId, jobId);
    const evidenceSnapshots = listEvidenceSnapshots(db, projectId);
    const latestEvidence = evidenceSnapshots[0];
    const compliancePack = {
      projectId,
      jobId,
      generatedAt: new Date().toISOString(),
      summary: report.payload.summary,
      complianceChecklist: report.payload.complianceChecklist ?? [],
      constraintGates: report.payload.constraintGates ?? [],
      evidenceCredibility: report.payload.evidenceCredibility ?? null,
      risks: report.payload.risks ?? [],
      assumptions: report.payload.assumptions ?? [],
      assumptionMap: report.payload.assumptionMap ?? [],
      ipStrategy: report.payload.ipStrategy ?? null,
      decisions,
      experiments,
      evidence: latestEvidence?.hits ?? [],
      logs: job?.logs ?? [],
    };
    const exportDir = path.join(app.getPath("userData"), "exports", "compliance-pack");
    const baseName = safeFileName(report.payload.summary, "compliance-pack");
    const zipPath = writablePathInside(userDataDir(), exportDir, `${baseName}-${fileToken(jobId, "job id").slice(0, 6)}-${Date.now()}.zip`);
    const zipWriter = createZipWriter();
    zipWriter.addFile(
      "compliance-pack.json",
      Buffer.from(JSON.stringify(compliancePack, null, 2), "utf8")
    );
    const pdfBuffer = await buildJobPdfBuffer(jobId);
    zipWriter.addFile("report.pdf", pdfBuffer);
    fs.writeFileSync(zipPath, zipWriter.toBuffer());
    return zipPath;
  };

  const exportRfqPackInternal = async (
    projectId: string,
    jobId: string,
    costOverrides?: Record<string, number>
  ) => {
    const report = getReportByJob(db, jobId);
    if (!report) {
      throw new Error("Report not found");
    }
    const materials = report.payload.simulation?.materials ?? [];
    const bom = materials.map((item) => {
      const unitCost = costOverrides?.[item.item];
      const quantity = item.quantity ?? "";
      const numericQty = Number(
        typeof quantity === "string" ? quantity.replace(/[^0-9.]/g, "") : quantity
      );
      const qtyValue = Number.isFinite(numericQty) && numericQty > 0 ? numericQty : undefined;
      const totalCost =
        typeof unitCost === "number" && typeof qtyValue === "number"
          ? unitCost * qtyValue
          : undefined;
      return {
        item: item.item,
        quantity: item.quantity,
        criticality: item.criticality ?? "",
        notes: item.notes ?? "",
        unitCost: typeof unitCost === "number" ? unitCost : undefined,
        totalCost,
      };
    });
    const bomCsvHeader = "item,quantity,criticality,notes,unit_cost,total_cost";
    const bomCsvRows = bom.map((row) => {
      const values = [
        row.item,
        row.quantity ?? "",
        row.criticality ?? "",
        row.notes ?? "",
        row.unitCost ?? "",
        row.totalCost ?? "",
      ].map((value) => `"${String(value).replace(/\"/g, '""')}"`);
      return values.join(",");
    });
    const rfqPayload = {
      projectId,
      jobId,
      summary: report.payload.summary,
      buildPlan: report.payload.buildPlan ?? report.payload.simulation?.actionPlan ?? [],
      supplierScout: report.payload.supplierScout ?? [],
      materials: bom,
      complianceChecklist: report.payload.complianceChecklist ?? [],
      constraints: report.payload.constraintGates ?? [],
    };
    const exportDir = path.join(app.getPath("userData"), "exports", "rfq-pack");
    const baseName = safeFileName(report.payload.summary, "rfq-pack");
    const zipPath = writablePathInside(userDataDir(), exportDir, `${baseName}-${fileToken(jobId, "job id").slice(0, 6)}-${Date.now()}.zip`);
    const zipWriter = createZipWriter();
    zipWriter.addFile(
      "rfq-pack.json",
      Buffer.from(JSON.stringify(rfqPayload, null, 2), "utf8")
    );
    zipWriter.addFile("bom.csv", Buffer.from([bomCsvHeader, ...bomCsvRows].join("\n"), "utf8"));
    fs.writeFileSync(zipPath, zipWriter.toBuffer());
    return zipPath;
  };

  // SR-02: paths the person picked in the export dialog this session.
  const exportGrants = createDestinationGrants();

  const exportReportBundleInternal = async (
    database: Database.Database,
    payload: {
      projectId: string;
      jobId: string;
      format?: "zip" | "folder";
      destination?: string;
      includePdf?: boolean;
    }
  ) => {
    const { projectId, jobId } = payload;
    fileToken(jobId, "job id");
    fileToken(projectId, "project id");
    // SR-37: no "..": the file system applies it after following a link, so it
    // could lead somewhere the grant below, which compares resolved paths, never saw.
    if (payload.destination && String(payload.destination).split(/[\\/]/).includes("..")) {
      throw new Error('Refused: an export destination may not contain "..".');
    }
    // SR-02: only a destination the person picked in the dialog this session.
    if (payload.destination && !exportGrants.isAllowed(payload.destination)) {
      throw new Error("Refused: that export destination was not picked in the save dialog.");
    }
    const report = getReportByJob(database, jobId);
    if (!report) {
      throw new Error("Report not found for bundle export.");
    }
    if (report.projectId !== projectId) {
      throw new Error("Refused: that job does not belong to this project.");
    }

    const exportRoot = path.join(app.getPath("userData"), "exports", "bundles");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const baseName = `bundle-${projectId}-${jobId.slice(0, 6)}-${timestamp}`;
    const format = payload.format ?? "zip";
    const includePdf = payload.includePdf ?? true;
    const media = listReportMedia(database, jobId);

    const reportJson = JSON.stringify(
      {
        meta: {
          projectId,
          jobId,
          generatedAt: new Date().toISOString(),
        },
        report: report.payload,
        media: media.map((item, index) => ({
          id: item.id,
          label: item.label,
          mime: item.mime,
          fileName: `media/${String(index + 1).padStart(2, "0")}-${safeFileName(
            item.label,
            "asset"
          )}${path.extname(item.filePath) || ""}`,
        })),
      },
      null,
      2
    );
    const roadmapSopsJson = report.payload.roadmapSops
      ? JSON.stringify(report.payload.roadmapSops, null, 2)
      : null;

    const pdfBuffer = includePdf ? await buildJobPdfBuffer(jobId) : null;
    const resolveDestination = () => {
      if (!payload.destination) {
        return { parentDir: exportRoot, filePath: "" };
      }
      // SR-37: write to the granted path itself, not the spelling the renderer sent.
      const dest = path.resolve(payload.destination);
      try {
        const stat = fs.existsSync(dest) ? fs.statSync(dest) : null;
        if (stat?.isDirectory()) {
          return { parentDir: dest, filePath: "" };
        }
      } catch {
        // Ignore stat errors and fall through.
      }
      return { parentDir: path.dirname(dest), filePath: dest };
    };

    if (format === "folder") {
      const { parentDir, filePath } = resolveDestination();
      const folderPath = filePath ? filePath : writablePathInside(payload.destination ? parentDir : userDataDir(), parentDir, baseName);
      fs.mkdirSync(folderPath, { recursive: true });
      fs.writeFileSync(path.join(folderPath, "report.json"), reportJson, "utf8");
      if (roadmapSopsJson) {
        fs.writeFileSync(path.join(folderPath, "roadmap-sops.json"), roadmapSopsJson, "utf8");
      }
      if (pdfBuffer) {
        fs.writeFileSync(path.join(folderPath, "report.pdf"), pdfBuffer);
      }
      if (media.length > 0) {
        const bundleMediaDir = path.join(folderPath, "media");
        fs.mkdirSync(bundleMediaDir, { recursive: true });
        for (const [index, item] of media.entries()) {
          // SR-35, SR-40: only media really inside userData (null for a
          // missing file too); copy the checked real path, not the row's.
          const source = realPathInside(userDataDir(), item.filePath);
          if (!source) {
            continue;
          }
          const fileName = `${String(index + 1).padStart(2, "0")}-${safeFileName(
            item.label,
            "asset"
          )}${path.extname(item.filePath) || ""}`;
          fs.copyFileSync(source, path.join(bundleMediaDir, fileName));
        }
      }
      const record = saveExportBundle(database, {
        projectId,
        jobId,
        format: "folder",
        filePath: folderPath,
      });
      return { bundlePath: record.filePath, format: "folder" as const };
    }

    const zipWriter = createZipWriter();
    zipWriter.addFile("report.json", Buffer.from(reportJson, "utf8"));
    if (roadmapSopsJson) {
      zipWriter.addFile("roadmap-sops.json", Buffer.from(roadmapSopsJson, "utf8"));
    }
    if (pdfBuffer) {
      zipWriter.addFile("report.pdf", pdfBuffer);
    }
    media.forEach((item, index) => {
      // SR-35, SR-40: only media really inside userData; read the checked path.
      const source = realPathInside(userDataDir(), item.filePath);
      if (!source) {
        return;
      }
      const fileName = `media/${String(index + 1).padStart(2, "0")}-${safeFileName(
        item.label,
        "asset"
      )}${path.extname(item.filePath) || ""}`;
      const data = fs.readFileSync(source);
      zipWriter.addFile(fileName, data);
    });

    const { parentDir, filePath } = resolveDestination();
    // SR-38: a picked file is written exactly as picked, with or without ".zip".
    const zipPath = filePath
      ? filePath
      : writablePathInside(payload.destination ? parentDir : userDataDir(), parentDir, `${baseName}.zip`);
    fs.mkdirSync(parentDir, { recursive: true });
    fs.writeFileSync(zipPath, zipWriter.toBuffer());
    const record = saveExportBundle(database, {
      projectId,
      jobId,
      format: "zip",
      filePath: zipPath,
    });
    return { bundlePath: record.filePath, format: "zip" as const };
  };

  const generateReportImageInternal = async (
    database: Database.Database,
    payload: { projectId: string; jobId: string; prompt?: string; label?: string },
    options?: { signal?: AbortSignal }
  ) => {
    const report =
      getReportByJob(database, payload.jobId) ??
      getLatestReport(database, payload.projectId);
    const fallbackTitle = report?.payload.summary ?? "Concept render";
    const prompt =
      payload.prompt ??
      `Photorealistic product hero render of: ${fallbackTitle}. Clean studio lighting, real-world materials, 3/4 view, shallow depth of field, no text, no labels, not schematic, not blueprint, not line art.`;

    const config = loadConfig();
    const imageProvider = config.imageProvider ?? "openai";
    let filePath = "";
    let mime = "";

    const writeFallback = () => {
      const svg = buildFallbackSvg("Concept render", fallbackTitle);
      const fileName = `concept-${fileToken(payload.jobId, "job id")}-${Date.now()}.svg`;
      filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
      fs.writeFileSync(filePath, svg, "utf8");
      mime = "image/svg+xml";
    };

    if (imageProvider === "nano-banana") {
      try {
        const image = await generateNanoBananaImage(prompt, {
          binPath: config.nanoBananaBin,
          apiKey: config.geminiApiKey,
          model: config.nanoBananaModel,
          size: config.nanoBananaSize ?? "1K",
          signal: options?.signal,
        });
        const extension = image.mime.includes("jpeg") ? "jpg" : "png";
        const fileName = `concept-${fileToken(payload.jobId, "job id")}-${Date.now()}.${extension}`;
        filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
        fs.writeFileSync(filePath, image.buffer);
        mime = image.mime;
      } catch (error) {
        console.warn(
          "[nano-banana] image generation failed, falling back to SVG:",
          // SR-65: the program's error output can repeat the key it was given.
          scrubSecrets(error instanceof Error ? error.message : String(error))
        );
        writeFallback();
      }
    } else if (imageProvider === "grok") {
      try {
        const image = await generateGrokImage(prompt, {
          auth: config.grokAuth === "api-key" ? "api-key" : "cli",
          apiKey: config.grokApiKey,
          binPath: config.grokBin,
          aspectRatio: "16:9",
          signal: options?.signal,
        });
        const extension = image.mime.includes("jpeg") ? "jpg" : image.mime.includes("webp") ? "webp" : "png";
        const fileName = `concept-${fileToken(payload.jobId, "job id")}-${Date.now()}.${extension}`;
        filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
        fs.writeFileSync(filePath, image.buffer);
        mime = image.mime;
      } catch (error) {
        console.warn(
          "[grok] image generation failed, falling back to SVG:",
          scrubSecrets(error instanceof Error ? error.message : String(error))
        );
        writeFallback();
      }
    } else if (imageProvider === "local-sd-webui") {
      const client = createLocalImageClient({
        baseUrl: config.imageBaseUrl,
        signal: options?.signal,
      });
      const image = await client.generateImage(prompt, {
        size: "1024x1024",
        signal: options?.signal,
      });
      const fileName = `concept-${fileToken(payload.jobId, "job id")}-${Date.now()}.png`;
      filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
      fs.writeFileSync(filePath, image.buffer);
      mime = image.mime;
    } else if (imageProvider === "openai") {
      if (!config.openaiApiKey) {
        writeFallback();
      } else {
        const client = createOpenAIClient({
          apiKey: config.openaiApiKey,
          model: config.openaiModel,
          imageModel: config.useCheapestImageModel ? undefined : config.openaiImageModel,
          signal: options?.signal,
        });
        const image = await client.generateImage(prompt, {
          size: "1024x1024",
          signal: options?.signal,
        });
        const extension = image.mime.includes("jpeg") ? "jpg" : "png";
        const fileName = `concept-${fileToken(payload.jobId, "job id")}-${Date.now()}.${extension}`;
        filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
        fs.writeFileSync(filePath, image.buffer);
        mime = image.mime;
      }
    } else {
      writeFallback();
    }

    return saveReportMedia(database, {
      projectId: payload.projectId,
      jobId: payload.jobId,
      kind: "image",
      label: payload.label ?? "Concept render",
      mime,
      filePath,
    });
  };

  ipcMain.handle("project:list", () => {
    return listProjects(db);
  });

  ipcMain.handle("project:create", (_event, name: string) => {
    return createProject(db, name);
  });

  ipcMain.handle("project:delete", (_event, projectId: string) => {
    if (!projectId) {
      throw new Error("Project id is required");
    }
    return deleteProject(db, projectId);
  });

  ipcMain.handle("project:rename", (_event, projectId: string, name: string) => {
    if (!projectId) {
      throw new Error("Project id is required");
    }
    if (typeof name !== "string") {
      // Coercing it to "Untitled project" silently lost the real name.
      throw new Error("A project name must be text.");
    }
    return renameProject(db, projectId, name);
  });

  ipcMain.handle("run:record", (_event, projectId: string, status: string) => {
    if (typeof projectId !== "string" || !projectId) {
      throw new Error("Project id is required, as text.");
    }
    if (!RUN_STATUSES.includes(status)) {
      throw new Error("A run status must be completed, cancelled or failed.");
    }
    return recordRun(db, projectId, status);
  });

  ipcMain.handle("draft:get", (_event, projectId: string) => {
    if (!projectId) {
      return null;
    }
    return getDraft(db, projectId);
  });

  ipcMain.handle("draft:save", (_event, projectId: string, draft: DraftInput) => {
    if (!projectId) {
      throw new Error("Project id is required");
    }
    return saveDraft(db, projectId, readDraftInput(draft));
  });

  ipcMain.handle("idea:parse-freetext", async (_event, freetext: string) => {
    if (!freetext || typeof freetext !== "string" || !freetext.trim()) {
      throw new Error("Free-text input is required.");
    }
    const config = loadConfig();
    const llm = resolveLlm(config);
    if (!llm) {
      throw new Error(
        "No LLM API key configured. Add an Anthropic or OpenAI key in Settings to use conversational entry."
      );
    }
    const client = createLLMClient({
      provider: llm.provider,
      apiKey: llm.apiKey,
      model: llm.model,
      baseUrl: llm.baseUrl,
    });
    const prompt = `Extract a structured invention description from the following free-form text. Return JSON only.

FREE-TEXT INPUT:
${freetext.trim()}

Return a JSON object with exactly these keys:
{
  "title": "<short invention title, 3-8 words>",
  "summary": "<1-2 sentence summary of what the invention does>",
  "description": "<expanded description of how it works, 2-4 sentences>",
  "constraints": "<comma-separated list of constraints, materials, cost limits, or empty string>",
  "assumptions": "<comma-separated list of assumptions or unknowns, or empty string>",
  "targetUsers": "<comma-separated list of target users, or empty string>",
  "environment": "<comma-separated list of operating environments, or empty string>"
}

If a field cannot be inferred from the text, use an empty string. Do not invent facts not present in the input.`;

    const response = await client.chat([
      { role: "system", content: "You are a structured data extractor. Return only valid JSON." },
      { role: "user", content: prompt },
    ]);

    const firstBrace = response.indexOf("{");
    const lastBrace = response.lastIndexOf("}");
    if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
      throw new Error("Failed to parse idea from free text. Please try again.");
    }
    let parsed: Record<string, unknown>;
    try {
      const value = JSON.parse(response.slice(firstBrace, lastBrace + 1)) as unknown;
      parsed = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    } catch {
      // A reply with broken JSON is the same failure as one with none.
      throw new Error("Failed to parse idea from free text. Please try again.");
    }
    // Models often answer a "comma-separated list" with a list: keep its text
    // items. Anything else that is not text (a number, an object) is dropped.
    const text = (value: unknown) =>
      typeof value === "string"
        ? value.trim()
        : Array.isArray(value)
          ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).join(", ")
          : "";
    return {
      title: text(parsed.title),
      summary: text(parsed.summary),
      description: text(parsed.description),
      constraints: text(parsed.constraints),
      assumptions: text(parsed.assumptions),
      targetUsers: text(parsed.targetUsers),
      environment: text(parsed.environment),
    };
  });

  ipcMain.handle("parsed:get", (_event, projectId: string) => {
    if (!projectId) {
      return null;
    }
    return getParsedIdea(db, projectId);
  });

  ipcMain.handle("parsed:save", (_event, projectId: string, parsed: ParsedIdeaInput) => {
    if (!projectId) {
      throw new Error("Project id is required");
    }
    return saveParsedIdea(db, projectId, readParsedIdeaInput(parsed));
  });

  ipcMain.handle("settings:get", (_event, projectId: string) => {
    if (!projectId) {
      return null;
    }
    return getProjectSettings(db, projectId);
  });

  ipcMain.handle("settings:accept-disclaimer", (_event, projectId: string) => {
    if (typeof projectId !== "string" || !projectId) {
      throw new Error("Project id is required, as text.");
    }
    return acceptDisclaimer(db, projectId);
  });

  const applyNetworkOverrides = (config?: AppConfig) => {
    if (config?.forceIpv4) {
      // Added once: this runs on every settings read and save (SR-61).
      process.env.NODE_OPTIONS = withNodeOption(process.env.NODE_OPTIONS, "--dns-result-order=ipv4first");
      if ("setDefaultResultOrder" in dns) {
        try {
          dns.setDefaultResultOrder("ipv4first");
        } catch {
          // Ignore DNS override failures.
        }
      }
    }
  };

  const normalizeText = (value?: string) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  };

  const normalizeHttpUrl = (value: string, label: string) => {
    try {
      const url = new URL(value);
      if (!/^https?:$/.test(url.protocol)) {
        throw new Error(`${label} must start with http:// or https://.`);
      }
      return url.toString().replace(/\/$/, "");
    } catch {
      throw new Error(`${label} is invalid.`);
    }
  };

  const clampNumber = (value: unknown, min: number, max: number, fallback: number) =>
    clampRounded(value, min, max, fallback);

  const normalizeConfig = (config?: AppConfig): AppConfig => {
    const llmProvider =
      config?.llmProvider === "openai" ||
      config?.llmProvider === "anthropic" ||
      config?.llmProvider === "meridian" ||
      config?.llmProvider === "codex" ||
      config?.llmProvider === "omniroute"
        ? config.llmProvider
        : undefined;
    const meridianBaseUrl = normalizeText(config?.meridianBaseUrl);
    const meridianModel = normalizeText(config?.meridianModel);
    const anthropicApiKey = normalizeText(config?.anthropicApiKey);
    const anthropicModel = normalizeText(config?.anthropicModel);
    const openaiApiKey = normalizeText(config?.openaiApiKey);
    const openaiModel = normalizeText(config?.openaiModel);
    const codexModel = normalizeText(config?.codexModel);
    const omnirouteApiKey = normalizeText(config?.omnirouteApiKey);
    const omnirouteBaseUrl = normalizeHttpUrl(
      config?.omnirouteBaseUrl || "http://127.0.0.1:20128/v1",
      "OmniRoute base URL"
    );
    const omnirouteModel = normalizeText(config?.omnirouteModel) || "auto";
    const openaiImageModel = normalizeText(config?.openaiImageModel);
    const patentApiKey = normalizeText(config?.patentApiKey);
    const imageProvider =
      config?.imageProvider &&
      ["nano-banana", "openai", "local-sd-webui", "grok", "mock"].includes(config.imageProvider)
        ? config.imageProvider
        : "nano-banana";
    const grokAuth = config?.grokAuth === "api-key" ? "api-key" : "cli";
    const grokApiKey = normalizeText(config?.grokApiKey);
    const grokBin = normalizeText(config?.grokBin);
    const nanoBananaBin = normalizeText(config?.nanoBananaBin);
    const nanoBananaModel = normalizeText(config?.nanoBananaModel);
    const nanoBananaSize =
      config?.nanoBananaSize && ["512", "1K", "2K", "4K"].includes(config.nanoBananaSize)
        ? config.nanoBananaSize
        : undefined;
    const geminiApiKey = normalizeText(config?.geminiApiKey);
    const rawImageBaseUrl = normalizeText(config?.imageBaseUrl);
    const rawPatentBaseUrl = normalizeText(config?.patentBaseUrl);
    const rawTrellisBaseUrl = normalizeText(config?.trellisBaseUrl);
    const imageBaseUrl = rawImageBaseUrl
      ? normalizeHttpUrl(rawImageBaseUrl, "Local image base URL")
      : undefined;
    const patentBaseUrl = rawPatentBaseUrl
      ? normalizeHttpUrl(rawPatentBaseUrl, "Patent API base URL")
      : undefined;
    const trellisBaseUrl = rawTrellisBaseUrl
      ? normalizeHttpUrl(rawTrellisBaseUrl, "Trellis base URL")
      : undefined;

    if (imageProvider === "local-sd-webui" && !imageBaseUrl) {
      throw new Error("Local image base URL is required for the GPU renderer.");
    }
    // A patent address with no key is allowed: it is what config:save leaves when
    // the address changes without a new key (the old key is dropped), and the
    // readers treat it as "patent search off" (analysis-agents.ts, pipeline.ts).
    // Refusing it made every later save fail until the person fixed the fields.
    if (patentApiKey && !patentBaseUrl) {
      throw new Error("Patent API base URL is required when API key is set.");
    }

    const simulationTimeBudgetMinutes = clampNumber(
      config?.simulationTimeBudgetMinutes,
      5,
      60,
      10
    );
    const simulationEngine =
      config?.simulationEngine &&
      ["auto", "openai", "mock", "external", "disabled"].includes(config.simulationEngine)
        ? config.simulationEngine
        : "auto";
    const simulationBaseUrl = normalizeText(config?.simulationBaseUrl);
    const simulationApiKey = normalizeText(config?.simulationApiKey);
    const simulationModel = normalizeText(config?.simulationModel);
    const normalizedSimulationBaseUrl = simulationBaseUrl
      ? normalizeHttpUrl(simulationBaseUrl, "Simulation engine base URL")
      : undefined;
    const simulationTimeoutMs = clampNumber(config?.simulationTimeoutMs, 30000, 180000, 90000);
    const simulationViabilityThreshold = clampNumber(
      config?.simulationViabilityThreshold,
      60,
      99,
      90
    );
    const simulationAllowFallbackModel = Boolean(config?.simulationAllowFallbackModel);
    const simulationProfile = config?.simulationProfile &&
      ["auto", "general", "hardware", "biotech", "energy", "software", "manufacturing", "aerospace"].includes(
        config.simulationProfile
      )
        ? config.simulationProfile
        : "auto";
    const simulationParameterFocus = normalizeText(config?.simulationParameterFocus);
    const simulationParameterRanges = normalizeText(config?.simulationParameterRanges);
    const simulationExternalProviderId = normalizeText(config?.simulationExternalProviderId);
    const cadProvider =
      config?.cadProvider &&
      ["primitive", "text-to-cad", "trellis-2", "disabled"].includes(config.cadProvider)
        ? config.cadProvider
        : "primitive";
    const trellisMode =
      config?.trellisMode && ["auto", "cpu", "gpu"].includes(config.trellisMode)
        ? config.trellisMode
        : "auto";

    if (simulationEngine === "external" && !normalizedSimulationBaseUrl && !simulationExternalProviderId) {
      throw new Error("Simulation engine base URL or provider is required for external mode.");
    }
    if (cadProvider === "trellis-2" && !trellisBaseUrl) {
      throw new Error("Trellis base URL is required for Trellis 2.");
    }

    return {
      llmProvider,
      meridianBaseUrl,
      meridianModel,
      anthropicApiKey,
      anthropicModel,
      openaiApiKey,
      openaiModel,
      codexModel,
      omnirouteApiKey,
      omnirouteBaseUrl,
      omnirouteModel,
      openaiImageModel,
      useCheapestImageModel: Boolean(config?.useCheapestImageModel),
      imageProvider,
      imageBaseUrl,
      nanoBananaBin,
      nanoBananaModel,
      nanoBananaSize,
      geminiApiKey,
      grokAuth,
      grokApiKey,
      grokBin,
      autoExportOnComplete: Boolean(config?.autoExportOnComplete),
      checkForUpdates: config?.checkForUpdates !== false,
      researchMode: effectiveResearchMode(config ?? {}),
      researchBrowserVisible: config?.researchBrowserVisible !== false,
      reviewWithSecondAi: config?.reviewWithSecondAi === true,
      pythonPath: typeof config?.pythonPath === "string" ? config.pythonPath : undefined,
      searchApiKey: normalizeText(config?.searchApiKey),
      autoExportFormat:
        config?.autoExportFormat === "folder" ? "folder" : "zip",
      autoExportSkipPdfWhenHeadless: Boolean(config?.autoExportSkipPdfWhenHeadless),
      forceIpv4: Boolean(config?.forceIpv4),
      patentApiKey,
      patentBaseUrl,
      useMockAgents: Boolean(config?.useMockAgents),
      simulationEngine,
      simulationBaseUrl: normalizedSimulationBaseUrl,
      simulationApiKey,
      simulationModel,
      simulationSearchMode: config?.simulationSearchMode,
      simulationTimeBudgetMinutes,
      simulationTimeoutMs,
      simulationViabilityThreshold,
      simulationGuaranteeMode: Boolean(config?.simulationGuaranteeMode),
      simulationAllowFallbackModel,
      simulationProfile,
      simulationParameterFocus,
      simulationParameterRanges,
      simulationExternalProviderId,
      trellisBaseUrl,
      trellisApiKey: normalizeText(config?.trellisApiKey),
      trellisHfToken: normalizeText(config?.trellisHfToken),
      trellisModel: normalizeText(config?.trellisModel),
      trellisMode,
      cadProvider,
    };
  };

  const resolveExternalProvider = (
    config: AppConfig,
    providerId?: string
  ): { baseUrl: string; apiKey?: string; name?: string } | null => {
    const targetId = providerId || config.simulationExternalProviderId;
    if (targetId) {
      const provider = getSimulationProvider(db, targetId);
      if (!provider) {
        throw new Error("Simulation provider not found.");
      }
      return { baseUrl: provider.baseUrl, apiKey: provider.apiKey, name: provider.name };
    }
    return null;
  };

  // SR-17: the key for a simulation server. A provider sends its own key. The
  // key in settings belongs to the settings' simulation address, so a provider
  // without a key gets it only when it is that same server. Otherwise a
  // renderer could save a provider at an address of its own choosing and
  // receive the saved key.
  const simulationKeyFor = (
    config: AppConfig,
    provider: { baseUrl: string; apiKey?: string } | null
  ): string | undefined => {
    if (!provider) return config.simulationApiKey;
    if (provider.apiKey) return provider.apiKey;
    const sameServer = (a?: string, b?: string) =>
      Boolean(a && b) && a!.trim().replace(/\/+$/, "").toLowerCase() === b!.trim().replace(/\/+$/, "").toLowerCase();
    return sameServer(provider.baseUrl, config.simulationBaseUrl) ? config.simulationApiKey : undefined;
  };

  // Real (non-mock) analysis jobs currently running; counted against the free limit.

  // Claude sign-in: make sure the local helper is answering before an AI call.
  const prepareClaudeSignin = async (config: AppConfig) => {
    if (!config.useMockAgents && config.llmProvider === "meridian") {
      await ensureClaudeGateway(config.meridianBaseUrl?.trim() || undefined);
    }
  };


  const readManifest = (): { version?: string; repository?: { url?: string } } => {
    try {
      return JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8"));
    } catch {
      return {};
    }
  };

  // Settings → "Try a search": run one search with the saved research setting and report what came back.
  ipcMain.handle("research:test", async (_event, query: string) => {
    const config = loadConfig();
    const mode = effectiveResearchMode(config);
    setResearchBrowserHeaded(config.researchBrowserVisible !== false);
    const found = await researchOnline({
      queries: [String(query ?? "").slice(0, 120)],
      mode,
      searchApiKey: config.searchApiKey,
      browserSearch: browserSearchAvailable() ? (q) => browserSearch(q) : undefined,
      readPage: mode === "browser" && browserSearchAvailable() ? (url) => browserReadPage(url) : undefined,
    });
    return {
      mode,
      browser: researchBrowserKind(),
      sources: found.sources,
      problems: found.problems,
      pagesRead: found.hits.filter((hit) => hit.snippet.includes("— From the page:")).length,
      hits: found.hits.slice(0, 8).map((hit) => ({ title: hit.title, url: hit.url, snippet: hit.snippet })),
    };
  });

  // Desktop app: show the research browser so a person can pass a "prove you are human" check.
  ipcMain.handle("research:open", () => showResearchBrowser());

  // Which browser research will use: "desktop" (the app's own), "chrome" (an installed one) or null.
  ipcMain.handle("research:browser", () => researchBrowserKind());

  ipcMain.handle("labs:probe", async () => {
    const config = loadConfig();
    const capabilities = await probeLabs({ pythonPath: config.pythonPath });
    return { capabilities, targets: listLabTargets() };
  });

  // ---------------------------------------------------------- managed GPU runtime
  // Forge provisions its own Python + PyTorch so nobody has to run pip by hand.
  // Detection is read-only and safe to call any time; install/remove mutate disk
  // and report progress back over the "gpu:progress" channel.

  ipcMain.handle("gpu:detect", async () => {
    const config = loadConfig();
    // Tested in gpu-runtime-wiring.test.ts: stateProblem is present only when
    // the state file is there but unusable.
    return gpuDetectReply(app.getPath("userData"), config.pythonPath);
  });

  let gpuProvisionAbort: AbortController | null = null;

  ipcMain.handle("gpu:install", async (event, options?: { packs?: ("boltz2" | "rfdiffusion")[] }) => {
    if (gpuProvisionAbort) throw new Error("A GPU runtime install is already running.");
    const config = loadConfig();
    gpuProvisionAbort = new AbortController();
    const send = (progress: unknown) => {
      if (!event.sender.isDestroyed()) event.sender.send("gpu:progress", progress);
    };
    try {
      const state = await provisionGpuRuntime({
        userDataPath: app.getPath("userData"),
        packs: options?.packs,
        probePythonPath: config.pythonPath,
        signal: gpuProvisionAbort.signal,
        onProgress: send,
      });
      registerManagedPython(state.pythonPath);
      return { ok: true, state };
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Install failed";
      // A raw uv stack trace means nothing to someone who never asked for a
      // package manager. Name the cause and say what to do about it.
      const message = /timed out|Request failed after|error sending request/i.test(raw)
        ? "The download kept timing out. Your connection may be too slow or unstable for the ~3 GB of GPU packages. Press the button again to resume — finished downloads are kept."
        : /Cancelled/i.test(raw)
          ? "Setup cancelled. Anything already downloaded is kept, so starting again will resume."
          : raw;
      send({ phase: "error", message });
      return { ok: false, message };
    } finally {
      gpuProvisionAbort = null;
    }
  });

  ipcMain.handle("gpu:cancel", () => {
    gpuProvisionAbort?.abort();
    return { ok: true };
  });

  ipcMain.handle("gpu:weights-status", async () => {
    try {
      return await boltz2WeightsStatus();
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Could not check the model weights." };
    }
  });

  let weightsAbort: AbortController | null = null;

  ipcMain.handle("gpu:download-weights", async (event) => {
    if (weightsAbort) throw new Error("A weight download is already running.");
    weightsAbort = new AbortController();
    const send = (progress: unknown) => {
      if (!event.sender.isDestroyed()) event.sender.send("gpu:progress", progress);
    };
    // Boltz-2 has no download-only command: the weights come with a short
    // warm-up prediction, which sends a test protein sequence to the public
    // MSA server. With research off nothing is looked up online, so the
    // warm-up does not run, and the person is told why.
    if (effectiveResearchMode(loadConfig()) === "off") {
      const message =
        "Research is off in Settings, so the Boltz-2 weights were not downloaded: the download runs a short warm-up prediction that sends a test protein sequence to the public MSA server. Turn research on in Settings to download them.";
      weightsAbort = null;
      send({ phase: "skipped", message });
      return { ok: false, skipped: true, message };
    }
    send({ phase: "models", message: "Downloading the Boltz-2 model weights (about 8 GB)…", percent: 10 });
    try {
      const result = await boltz2DownloadWeights({}, { signal: weightsAbort.signal });
      if (result.error) {
        send({ phase: "error", message: result.error });
        return { ok: false, message: result.error };
      }
      send({
        phase: "done",
        message: result.already_present ? "The model weights were already downloaded." : "Model weights ready.",
        percent: 100,
      });
      return { ok: true, ...result };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The weight download failed.";
      send({ phase: "error", message });
      return { ok: false, message };
    } finally {
      weightsAbort = null;
    }
  });

  ipcMain.handle("gpu:remove", async () => {
    if (gpuProvisionAbort) throw new Error("Cannot remove the runtime while it is installing.");
    await removeGpuRuntime(app.getPath("userData"));
    registerManagedPython(null);
    return { ok: true };
  });

  ipcMain.handle("app:check-update", () =>
    checkForUpdate({ manifest: readManifest(), enabled: loadConfig().checkForUpdates !== false })
  );

  ipcMain.handle("config:get", () => {
    const config = loadConfig();
    applyNetworkOverrides(config);
    return redactConfigSecrets(config);
  });

  ipcMain.handle("config:save", (_event, config: AppConfig) => {
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("Settings must be sent as an object.");
    }
    assertConfigValueTypes(config as Record<string, unknown>);
    const current = loadConfig();
    const normalized = normalizeConfig(mergeConfigSecrets(config ?? {}, current));
    // Settings that name a program are not the renderer's to choose (SR-01).
    // nanoBananaBin has no control in Settings: it is set in config.json or by
    // NANO_BANANA_BIN, so whatever the renderer sends is ignored. pythonPath is
    // chosen in Settings, so a changed value must be a real Python program;
    // an unchanged one (including one set by hand in config.json) is kept.
    normalized.nanoBananaBin = current.nanoBananaBin;
    // The same for the Grok CLI's location: config.json only.
    normalized.grokBin = current.grokBin;
    // The project panel saves only the fields it shows; a save that does not
    // mention the Grok route keeps the one chosen in Settings.
    if ((config as AppConfig).grokAuth === undefined && current.grokAuth) {
      normalized.grokAuth = current.grokAuth;
    }
    if (normalized.pythonPath !== undefined && normalized.pythonPath !== current.pythonPath) {
      normalized.pythonPath = checkPythonPath(normalized.pythonPath);
    }
    // meridianBaseUrl is not checked by normalizeConfig (an empty value means the
    // built-in gateway). A changed one must be an http(s) address.
    if (normalized.meridianBaseUrl && normalized.meridianBaseUrl !== current.meridianBaseUrl) {
      assertHttpUrl(normalized.meridianBaseUrl, "Claude gateway address");
    }
    // A key saved for one server must not follow a change of address.
    if (normalized.omnirouteBaseUrl !== normalizeConfig(current).omnirouteBaseUrl) {
      normalized.omnirouteApiKey = undefined;
    }
    // The same rule for the other services that pair an address with a key:
    // if the address changed and no new key came with it, the stored key was
    // meant for the old server and is not sent to the new one. A key typed in
    // the same save is kept, since that is the person choosing it.
    //
    // "No new key" has to include the masked placeholder. The settings screens
    // never hold a real key: they are shown the placeholder and send it back
    // with whatever was edited, so a save that changes only the address still
    // carries a non-empty key field. Reading that as a freshly typed key kept
    // the old key for the new address in exactly the ordinary case.
    const previous = normalizeConfig(current);
    const incoming = (config ?? {}) as Record<string, unknown>;
    const pairs = [
      ["patentBaseUrl", "patentApiKey"],
      ["simulationBaseUrl", "simulationApiKey"],
      ["trellisBaseUrl", "trellisApiKey"],
      // The Hugging Face token goes to the Trellis address too (SR-15).
      ["trellisBaseUrl", "trellisHfToken"],
    ] as const;
    for (const [address, key] of pairs) {
      if (staleKeyForChangedAddress(normalized[address], previous[address], incoming[key])) {
        normalized[key] = undefined;
      }
    }
    saveConfig(normalized);
    const saved = loadConfig();
    applyNetworkOverrides(saved);
    return redactConfigSecrets(saved);
  });

  ipcMain.handle("codex:status", () => getCodexAppServer().getStatus());

  // Guided setup: a read-only scan for connections that already exist here.
  ipcMain.handle("setup:detect", () =>
    detectConnections({
      codexStatus: () => getCodexAppServer().getStatus(),
      claudeStatus: () => getClaudeSigninStatus(),
      env: process.env,
    })
  );

  ipcMain.handle("claude:status", () => getClaudeSigninStatus());

  // Test a chosen connection with one real reply, and save it only if asked.
  // `test: false` saves without testing (the user chose "use it anyway").
  ipcMain.handle(
    "setup:connect",
    async (_event, payload: { candidate: SetupCandidate; test?: boolean; save?: boolean }) => {
      const candidate = payload?.candidate;
      if (!candidate || !["codex", "claude-signin", "openai", "anthropic", "local"].includes(candidate.kind)) {
        throw new Error("Choose a connection first.");
      }
      const result =
        payload.test === false
          ? ({ ok: true, ms: 0, reply: "" } as const)
          : await testCandidate(candidate, process.env, {
              prepare: candidate.kind === "claude-signin" ? () => ensureClaudeGateway() : undefined,
            });
      if (!result.ok || !payload.save) return { ...result, saved: false };

      const resolved = resolveCandidate(candidate, process.env);
      const current = loadConfig();
      const next: AppConfig = { ...current, llmProvider: resolved.provider, useMockAgents: false };
      if (resolved.provider === "openai") {
        next.openaiApiKey = resolved.apiKey;
        if (resolved.model) next.openaiModel = resolved.model;
      } else if (resolved.provider === "anthropic") {
        next.anthropicApiKey = resolved.apiKey;
        if (resolved.model) next.anthropicModel = resolved.model;
      } else if (resolved.provider === "codex") {
        if (resolved.model) next.codexModel = resolved.model;
      } else if (resolved.provider === "meridian") {
        next.meridianBaseUrl = resolved.baseUrl;
        if (resolved.model) next.meridianModel = resolved.model;
      } else {
        next.omnirouteBaseUrl = resolved.baseUrl;
        next.omnirouteModel = resolved.model ?? "auto";
        // Always replace the stored key so one server's key is never sent to another.
        next.omnirouteApiKey = resolved.apiKey === "local" ? undefined : resolved.apiKey;
      }
      saveConfig(normalizeConfig(next));
      return { ...result, saved: true };
    }
  );

  ipcMain.handle("codex:login", async () => {
    const login = await getCodexAppServer().startChatGptLogin();
    void login.completion.catch(() => undefined);
    try {
      // The address comes from the Codex app server, not from Forge. Hand the
      // system only a web page: file:, javascript:, custom schemes and the
      // like would open a local file or another app instead.
      await shell.openExternal(assertWebUrl(login.authUrl, "The sign-in page"));
    } catch (error) {
      await getCodexAppServer().cancelLogin(login.loginId);
      throw error;
    }
    return { started: true as const, authUrl: login.authUrl };
  });

  ipcMain.handle("codex:logout", () => getCodexAppServer().logout());

  const redactSimulationProvider = ({ apiKey, ...provider }: SimulationProviderRecord) => ({
    ...provider,
    apiKeyConfigured: Boolean(apiKey),
  });

  ipcMain.handle("simulation-providers:list", () =>
    listSimulationProviders(db).map(redactSimulationProvider)
  );

  ipcMain.handle(
    "simulation-providers:save",
    (_event, payload: { id?: string; name?: string; baseUrl?: string; apiKey?: string }) => {
      const name = payload?.name?.trim() ?? "";
      if (!name) {
        throw new Error("Provider name is required.");
      }
      const baseUrl = payload?.baseUrl?.trim() ?? "";
      if (!baseUrl) {
        throw new Error("Provider base URL is required.");
      }
      const normalizedBaseUrl = normalizeHttpUrl(baseUrl, "Simulation provider base URL");
      return redactSimulationProvider(
        saveSimulationProvider(db, {
          id: payload?.id?.trim() || undefined,
          name,
          baseUrl: normalizedBaseUrl,
          apiKey: payload?.apiKey?.trim() || undefined,
        })
      );
    }
  );

  ipcMain.handle("simulation-providers:delete", (_event, payload: { id?: string }) => {
    const id = payload?.id?.trim() ?? "";
    if (!id) {
      throw new Error("Provider id is required.");
    }
    deleteSimulationProvider(db, id);
    return { ok: true };
  });

  ipcMain.handle(
    "simulation:check-external",
    async (_event, payload?: { providerId?: string }) => {
      const config = loadConfig();
      const resolved = resolveExternalProvider(config, payload?.providerId);
      const baseUrl = resolved?.baseUrl ?? config.simulationBaseUrl;
      if (!baseUrl) {
        throw new Error("Simulation engine base URL missing.");
      }
      return checkExternalSimulation({
        baseUrl,
        apiKey: simulationKeyFor(config, resolved),
      });
    }
  );

  const showOpenDialog = (options: Electron.OpenDialogOptions) => {
    const window = BrowserWindow.getFocusedWindow();
    return window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options);
  };

  const showSaveDialog = (options: Electron.SaveDialogOptions) => {
    const window = BrowserWindow.getFocusedWindow();
    return window ? dialog.showSaveDialog(window, options) : dialog.showSaveDialog(options);
  };

  ipcMain.handle(
    "dialog:pick-export-destination",
    async (_event, payload: { format?: "zip" | "folder" }) => {
      const format = payload?.format ?? "zip";
      if (format === "folder") {
        const result = await showOpenDialog({
          title: "Select export folder",
          properties: ["openDirectory", "createDirectory"],
        });
        if (result.canceled || result.filePaths.length === 0) {
          return null;
        }
        exportGrants.allow(result.filePaths[0]);
        pickedExportDestinations.add(path.resolve(result.filePaths[0]));
        return result.filePaths[0];
      }
      const result = await showSaveDialog({
        title: "Save report bundle",
        defaultPath: path.join(app.getPath("downloads"), "forge-report-bundle.zip"),
        filters: [{ name: "Zip archive", extensions: ["zip"] }],
      });
      if (result.canceled || !result.filePath) {
        return null;
      }
      exportGrants.allow(result.filePath);
      pickedExportDestinations.add(path.resolve(result.filePath));
      return result.filePath;
    }
  );

  ipcMain.handle("report:list-bundles", async (_event, projectId: string) => {
    if (!projectId) {
      throw new Error("Project id is required.");
    }
    return listExportBundles(db, projectId);
  });

  ipcMain.handle("openai:list-models", async () => {
    const config = loadConfig();
    if (!config.openaiApiKey) {
      throw new Error("OpenAI key missing.");
    }
    const response = await requestWithRetry(
      "https://api.openai.com/v1/models",
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${config.openaiApiKey}`,
        },
      },
      { timeoutMs: 20000, retries: 1 }
    );
    if (!response.ok) {
      const errorText = await readErrorBody(response, [config.openaiApiKey]);
      throw new Error(`OpenAI models error: ${response.status} ${errorText}`);
    }
    const data = await readJson<{ data?: { id?: string }[] }>(response, "OpenAI");
    const models = (data.data ?? [])
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id))
      .sort();
    return models;
  });

  /**
   * Ask a local AI server which models it actually has.
   *
   * Settings previously offered a free-text "Model name" box with "for example
   * llama3.1 or qwen2.5" as the only guidance, so connecting a local model
   * meant knowing its exact tag and typing it correctly. A near miss -
   * "llama3.2" for "llama3.2:3b" - is accepted at save time and only fails
   * later, mid-analysis, as a model-not-found from the server. The server knows
   * the answer, so it gets asked.
   *
   * Two shapes are accepted because the two common servers differ: Ollama's
   * native /api/tags returns {models:[{name}]} while anything
   * OpenAI-compatible, LM Studio included, returns {data:[{id}]} from
   * /v1/models. The address the user pasted may be either the root or the /v1
   * endpoint, so both are tried rather than demanding a particular form.
   */
  /**
   * An error caused by what the user typed or by a server that is not running,
   * rather than by a fault. Marked so the web adapter can log it as a refusal
   * instead of a 500 with a stack trace; in the desktop app it is an ordinary
   * rejection either way.
   */
  const expectedError = (message: string) => Object.assign(new Error(message), { expected: true });

  ipcMain.handle("local:list-models", async (_event, rawBaseUrl?: string) => {
    const configured = loadConfig().omnirouteBaseUrl;
    const base = String(rawBaseUrl ?? configured ?? "").trim().replace(/\/+$/, "");
    if (!base) throw expectedError("Enter the server address first.");
    if (!/^https?:\/\//i.test(base)) throw expectedError("The address must start with http:// or https://");
    const root = base.replace(/\/v1$/i, "");
    const attempts = [`${root}/v1/models`, `${root}/api/tags`];
    const problems: string[] = [];
    for (const url of attempts) {
      try {
        const response = await requestWithRetry(url, { method: "GET" }, { timeoutMs: 8000, retries: 0 });
        if (!response.ok) {
          problems.push(`${url} answered ${response.status}`);
          continue;
        }
        const body = (await response.json()) as { data?: { id?: string }[]; models?: { name?: string }[] };
        const models = [
          ...(body.data ?? []).map((item) => item.id),
          ...(body.models ?? []).map((item) => item.name),
        ]
          .filter((name): name is string => Boolean(name && name.trim()))
          .sort();
        if (models.length > 0) return models;
        problems.push(`${url} listed no models`);
      } catch (error) {
        problems.push(`${url}: ${error instanceof Error ? error.message : "no answer"}`);
      }
    }
    // Say where it looked, so "no models" is diagnosable rather than mysterious.
    throw expectedError(
      `No models found. Checked ${attempts.join(" and ")}. ` +
        `Is the server running? ${problems.slice(0, 2).join("; ")}`
    );
  });

  ipcMain.handle("system:get-openscad", () => {
    return getOpenScadInfo();
  });

  ipcMain.handle("system:get-gpu-info", async () => {
    const info = await app.getGPUInfo("basic");
    const features = app.getGPUFeatureStatus();
    return { info, features };
  });

  ipcMain.handle("analysis:latest", (_event, projectId: string) => {
    if (!projectId) {
      return null;
    }
    return getLatestJob(db, projectId);
  });

  ipcMain.handle("analysis:list", (_event, projectId: string) => {
    if (!projectId) {
      return [];
    }
    return listJobs(db, projectId);
  });

  ipcMain.handle("analysis:get", (_event, jobId: string) => {
    if (!jobId) {
      return null;
    }
    return getJobById(db, jobId);
  });

  ipcMain.handle("analysis:cancel", (_event, jobId: string) => {
    if (!jobId) {
      throw new Error("Job id is required");
    }
    const state = activeJobs.get(jobId);
    if (!state) {
      return { status: "not-running" };
    }
    state.cancelled = true;
    state.controller.abort();
    const cancelLog: JobLogEntry = {
      timestamp: new Date().toISOString(),
      stage: "pipeline",
      status: "cancelled",
      message: "Cancellation requested by user.",
    };
    const job = appendJobLog(db, jobId, cancelLog);
    emitAnalysisStatus({
      jobId: job.id,
      projectId: job.projectId,
      jobStatus: job.status,
      stages: job.stages,
      log: cancelLog,
    });
    return { status: "cancelling" };
  });

  ipcMain.handle("evidence:list", (_event, projectId: string) => {
    if (!projectId) {
      return [];
    }
    return listEvidenceSnapshots(db, projectId);
  });

  ipcMain.handle("report:latest", (_event, projectId: string) => {
    if (!projectId) {
      return null;
    }
    return getLatestReport(db, projectId);
  });

  ipcMain.handle("report:by-job", (_event, jobId: string) => {
    if (!jobId) {
      return null;
    }
    return getReportByJob(db, jobId);
  });

  ipcMain.handle("media:list", (_event, jobId: string) => {
    if (!jobId) {
      return [];
    }
    return listReportMedia(db, jobId);
  });

  ipcMain.handle("media:list-by-project", (_event, projectId: string) => {
    if (!projectId) {
      return [];
    }
    return listProjectMedia(db, projectId);
  });

  ipcMain.handle(
    "media:load-model",
    (_event, payload: { filePath: string }) => {
      const filePath = payload?.filePath ?? "";
      if (!filePath) {
        throw new Error("Model path is required.");
      }
      const resolvedPath = path.resolve(filePath);
      const userDataRoot = path.resolve(app.getPath("userData"));
      // SR-05: a real containment check, not a prefix match, and again with
      // every link followed, so neither a sibling folder named like userData
      // nor a link inside it that points out can be read.
      if (!isInside(userDataRoot, resolvedPath)) {
        throw new Error("Model path is outside the app data directory.");
      }
      if (!fs.existsSync(resolvedPath)) {
        throw new Error("Model file not found.");
      }
      if (!isRealPathInside(userDataRoot, resolvedPath)) {
        throw new Error("Model path is outside the app data directory.");
      }
      const extension = path.extname(resolvedPath).toLowerCase();
      if (extension !== ".obj" && extension !== ".stl") {
        throw new Error("Only OBJ or ASCII STL models are supported.");
      }
      const raw = fs.readFileSync(resolvedPath, "utf8");
      if (extension === ".stl" && !raw.trimStart().toLowerCase().startsWith("solid")) {
        throw new Error("Binary STL not supported.");
      }
      return { format: extension.slice(1), data: raw };
    }
  );

  ipcMain.handle(
    "media:generate-image",
    async (
      _event,
      payload: { projectId: string; jobId: string; prompt?: string; label?: string }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);

      return generateReportImageInternal(db, {
        projectId,
        jobId,
        prompt: payload?.prompt,
        label: payload?.label,
      });
    }
  );

  ipcMain.handle(
    "media:save-video",
    async (
      _event,
      payload: {
        projectId: string;
        jobId: string;
        label?: string;
        mime?: string;
        data: ArrayBuffer;
      }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      const buffer = readVideoBytes(payload?.data);

      const mime = payload?.mime ?? "video/webm";
      // The random part keeps two saves in the same millisecond apart, and
      // "wx" refuses to replace a file that is already there.
      const fileName = `simulation-${fileToken(jobId, "job id")}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.webm`;
      const filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
      fs.writeFileSync(filePath, buffer, { flag: "wx" });

      return saveReportMedia(db, {
        projectId,
        jobId,
        kind: "video",
        label: payload?.label ?? "Simulation timelapse",
        mime,
        filePath,
      });
    }
  );

  // ---------------------------------------------------------------------
  // Simulator Lab: after a Hold or No-go, keep hunting for a design that works.
  //
  // A job runs in this process and reports every attempt as it finishes. The
  // controls are deliberately coarse — pause, resume, stop — because the point
  // is a run you can leave alone for hours and still trust afterwards.

  /*
   * The labs a run may credit a measurement to.
   *
   * The id has to be the one a measurement actually carries, because the panel
   * turns a value credited to a lab this list does not name into "not
   * measured" — rightly, since a figure from a lab that did not run is worse
   * than no figure. This listed the cascade stage "rdkit" while cheminfo
   * measurements are filed, correctly, under the lab "cheminfo", so every
   * property RDKit computed was thrown away at the last step and the panel
   * said the lab was unavailable while the same panel listed it as available.
   *
   * ChEMBL is listed only when it actually answered. It is a public service
   * over the network, and a run that could not reach it has no business
   * claiming it as a source.
   */
  type ChemblPanelState = {
    chemblAsked?: boolean;
    chemblAnswered?: boolean;
    /** "saved copy from 18 Dec 2026", when the answer was not live. */
    chemblCopyNote?: string | null;
    /** Why ChEMBL could not be used. */
    chemblProblem?: string;
    /** Set when molecules were found but no potency model could be fitted. */
    potencyProblem?: string | null;
  };
  const labsAvailable = (c: { canCheminfo: boolean; canDock: boolean } & ChemblPanelState) =>
    [
      { id: "monte-carlo", name: "Monte-Carlo" },
      ...(c.canCheminfo ? [{ id: "cheminfo", name: "Cheminformatics (RDKit)" }] : []),
      ...(c.chemblAnswered
        ? [
            {
              id: "bioactivity",
              // A saved answer is named as one. Nothing on this screen should
              // let a copy pass for what ChEMBL said today.
              name: c.chemblCopyNote
                ? `Measured bioactivity (ChEMBL, ${c.chemblCopyNote})`
                : "Measured bioactivity (ChEMBL)",
            },
          ]
        : []),
      ...(c.canDock ? [{ id: "docking", name: "Molecular docking" }] : []),
    ];
  const labsMissing = (c: { canCheminfo: boolean; canDock: boolean } & ChemblPanelState) =>
    [
      ...(c.canCheminfo
        ? []
        : [
            {
              id: "cheminfo",
              name: "Cheminformatics (RDKit)",
              // The remedy, not just the diagnosis: the list that shipped with
              // this build holds the versions it was tested against.
              reason: `RDKit is not installed — ${installHint()}`,
            },
          ]),
      ...(c.chemblAsked && !c.chemblAnswered
        ? [
            {
              id: "bioactivity",
              name: "Measured bioactivity (ChEMBL)",
              // Worded for what happened. "No measurement, or could not be
              // reached" was one sentence for two situations whose remedies
              // are opposite.
              reason: c.chemblProblem ?? "ChEMBL holds no measurements for this target.",
            },
          ]
        : []),
      ...(c.potencyProblem
        ? [{ id: "potency-model", name: "Potency prediction", reason: c.potencyProblem }]
        : []),
      ...(c.canDock ? [] : [{ id: "docking", name: "Molecular docking", reason: "AutoDock Vina is not installed" }]),
    ];

  type SimLabControl = { want: "pause" | "stop" | null };
  const simlabJobs = new Map<string, SimLabControl>();

  const PRESET_CAPS: Record<SimLabPreset, { wallClockMs: number; modelCalls: number; maxAttempts: number; roundsWithoutImprovement: number }> = {
    quick: { wallClockMs: 5 * 60_000, modelCalls: 0, maxAttempts: 24, roundsWithoutImprovement: 3 },
    standard: { wallClockMs: 30 * 60_000, modelCalls: 0, maxAttempts: 120, roundsWithoutImprovement: 5 },
    overnight: { wallClockMs: 10 * 60 * 60_000, modelCalls: 0, maxAttempts: 2000, roundsWithoutImprovement: 12 },
  };

  /*
   * How far from known chemistry each effort level is allowed to look.
   *
   * Time and attempts were the only things a preset changed, and on the
   * chemistry they bought nothing: the generator keeps whatever every seed
   * molecule shares, and with three seeds that common part is 24 atoms, 92% of
   * the smallest of them. Only ten to twenty molecules exist that contain 92%
   * of a scaffold and differ from it, so raising the attempt budget from 24 to
   * 2000 produced the same handful. Asking for fifty molecules returned
   * seventeen and asking for four hundred returned ten.
   *
   * The dial that does work is the number of seeds, because the shared part
   * loosens as more molecules have to share it: seven seeds share 11 atoms,
   * 46%, and reach considerably further than three. Measured on COX-2,
   * constraining on the parents' scaffold instead keeps 14 molecules at a
   * median similarity of 0.84 to a parent with 2 new ring systems, and
   * dropping the constraint altogether keeps 65 at 0.66 with 25 — far more
   * exploration and no reason left to think any of it binds the target.
   *
   * So effort buys reach, and reach costs confidence. The core's share is
   * reported beside the molecules either way, so the cost is visible rather
   * than implied.
   */
  /*
   * Where CReM's fragment database lives, when someone has fetched it.
   *
   * It is a gigabyte of ChEMBL fragment contexts and far too large to bundle,
   * so the lab looks for it and does without it when it is not there. With it,
   * a swap draws on fragments seen in the same context across all of ChEMBL
   * rather than only the pieces of the seeds themselves: measured on six COX-2
   * actives, ten times the new ring systems per molecule and fifteen times
   * faster. Without it, BRICS still runs and the run still happens.
   */
  const cremDbPath = () => path.join(app.getPath("userData"), "lab-data", "crem", "chembl22_sa2_hac12.db");

  const PRESET_SEARCH: Record<
    SimLabPreset,
    { seeds: number; generated: number; perRound: number; cremRadius: number; note: string }
  > = {
    quick: {
      seeds: 3,
      generated: 4,
      perRound: 1,
      cremRadius: 1,
      note: "close analogues of the most potent molecules only",
    },
    standard: {
      seeds: 10,
      generated: 24,
      perRound: 2,
      cremRadius: 2,
      note: "a looser shared core, so substituents may move as well as swap",
    },
    overnight: {
      seeds: 40,
      generated: 120,
      perRound: 6,
      cremRadius: 3,
      note: "the loosest core these molecules support, which reaches furthest and is least certain",
    },
  };

  /*
   * What the lab is doing before it can show anything.
   *
   * Setting a run up takes the better part of a minute — resolving the target,
   * reading hundreds of measurements, building molecules, fitting a model —
   * and the screen said "Starting the Simulator Lab…" for all of it. That
   * reads as a hang rather than as work.
   *
   * These go out on the same channel as the status and are marked so the
   * panel's own source ignores them: it keys on jobId, and a payload without
   * a status would otherwise be taken for one.
   */
  const emitSimLabSetup = (jobId: string, step: string) => {
    BrowserWindow.getAllWindows().forEach((window) => {
      window.webContents.send(SIMLAB_EVENTS, { kind: "setup", jobId, step });
    });
  };

  const emitSimLabStatus = (status: unknown) => {
    const payload = scrubSecretsDeep(status);
    BrowserWindow.getAllWindows().forEach((window) => {
      window.webContents.send(SIMLAB_EVENTS, payload);
    });
  };

  ipcMain.handle(
    SIMLAB_START,
    async (_event, payload: { projectId: string; jobId: string; preset?: SimLabPreset }) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      const report = getReportByJob(db, jobId) ?? getLatestReport(db, projectId);
      if (!report) {
        throw new Error("That idea has no finished result to work from yet.");
      }
      const seeded = seedSimLabTargets(report.payload);
      if (seeded.kind !== "seeded") {
        // Not every verdict gives the lab something to aim at, and guessing a
        // target would make the whole run meaningless.
        throw new Error(
          "This result has no blocking constraint with a number to aim at, so there is nothing for the lab to close."
        );
      }
      const preset: SimLabPreset =
        payload?.preset === "quick" || payload?.preset === "overnight" ? payload.preset : "standard";
      const run = createSimLabRun(db, {
        projectId,
        source: { jobId, reportId: report.id },
        preset,
        caps: PRESET_CAPS[preset],
        targets: seeded.targets,
        context: seeded.context,
      });

      // What this machine can actually measure. The lab says plainly which
      // tools were missing rather than scoring a change it could not test.
      const capabilities = await probeLabs({ pythonPath: loadConfig().pythonPath });

      /*
       * What the lab proposes and how it measures.
       *
       * A finished report already carries a runnable model — inputs with
       * ranges, outputs with formulas, requirements with thresholds — so a
       * change here is a commitment to hold one or more of those inputs in a
       * tighter range, and measuring it is re-running the report's own trials
       * with that commitment in place. No model is asked to invent a number.
       */
      const tests = report.payload.numericalTests;
      const simModel = tests
        ? {
            title: tests.title,
            inputs: tests.inputs,
            outputs: tests.outputs,
            // A requirement with no output cannot be read off a run of the
            // model, so it is left out rather than scored against nothing.
            requirements: tests.requirements
              .filter((r): r is typeof r & { output: string } => typeof r.output === "string")
              .map((r) => ({
                label: r.label,
                output: r.output,
                op: r.op,
                target: r.target,
                unit: r.unit,
              })),
          }
        : null;
      // Keyed by the change's own words, which is all the cascade passes through.
      const proposals = new Map<string, ModelProposal>();
      const molecules = new Map<string, ChemblCandidate>();
      const generated = new Map<string, AssessedMolecule>();

      /*
       * The second axis: real chemistry.
       *
       * The model search answers what you would have to hold for the numbers to
       * work. It cannot say whether a molecule exists that does the job,
       * because its inputs are ranges a language model wrote. When the report
       * named a protein, this asks ChEMBL what has actually been measured
       * against it, and the cheminfo lab what those molecules are like.
       *
       * The off-target is the safety half and is not optional for the families
       * that have one: a COX-2 inhibitor equally happy on COX-1 is an ordinary
       * NSAID, and that comparison is what the rofecoxib withdrawal turned on.
       */
      const gene = report.payload.labResults?.proteins?.[0]?.geneSymbol;
      const OFF_TARGET_OF: Record<string, { gene: string; name: string }> = {
        PTGS2: { gene: "PTGS1", name: "COX-1" },
        PTGS1: { gene: "PTGS2", name: "COX-2" },
      };
      let moleculeTargetName: string | null = null;
      let resolvedTargetChemblId: string | null = null;
      let offTargetGene: { gene: string; name: string; chemblId?: string } | null = null;
      let candidates: ChemblCandidate[] = [];
      /*
       * What ChEMBL did, collected as it happens.
       *
       * Its sorted queries answered in 6 seconds one morning and in 56 to 120
       * the same afternoon, and at fifteen seconds a lookup the lab gave up in
       * silence and ran with no molecules, indistinguishable on screen from a
       * target with no data. Failures and the origin of each answer (live, or a
       * saved copy and from when) are gathered here so the panel can say which.
       */
      const chemblFailures: SourceFailure[] = [];
      const chemblOrigins = new Map<string, import("./labs/biomed.js").ChemblOrigin>();
      const chemblLookup = {
        cache: createFileCache(path.join(app.getPath("userData"), "lab-data", "chembl-cache")),
        onFailure: (failure: SourceFailure) => chemblFailures.push(failure),
        onOrigin: (what: string, origin: import("./labs/biomed.js").ChemblOrigin) => chemblOrigins.set(what, origin),
      };

      if (gene && capabilities.canCheminfo) {
        emitSimLabSetup(jobId, `Looking up ${gene} in ChEMBL`);
        const resolved = await fetchChemblTarget(gene, chemblLookup);
        if (resolved) {
          moleculeTargetName = resolved.name;
          resolvedTargetChemblId = resolved.targetChemblId;
          /*
           * The effort level decides how many, because the proposer offers one
           * molecule a round and takes the measured ones first: the count is
           * also how many rounds pass before an assembled molecule is tried at
           * all. At twelve the run hit its no-improvement stop first and
           * reached none of them in 72 attempts. Measured still come first;
           * they no longer fill the budget on their own.
           */
          emitSimLabSetup(jobId, `Reading measured inhibitors of ${resolved.name}`);
          candidates = await fetchChemblCandidates(resolved.targetChemblId, {
            ...chemblLookup,
            minPchembl: 8,
            limit: PRESET_SEARCH[preset].seeds,
          });
          const off = OFF_TARGET_OF[gene.toUpperCase()];
          if (off) {
            const offResolved = await fetchChemblTarget(off.gene, chemblLookup);
            offTargetGene = offResolved ? { ...off, chemblId: offResolved.targetChemblId } : off;
          }
        }
      }

      /*
       * Molecules the lab builds itself, from the fragments of the ones that
       * were measured.
       *
       * Generated once, before the run, because a BRICS build walks thousands
       * of assemblies and is not something to repeat per attempt. Each is
       * looked up in ChEMBL by structure: known means the lab rediscovered
       * real chemistry, unknown means nobody has tested it and its activity
       * is unknown rather than low or promising.
       *
       * The part to preserve is not named here and is not a table of families
       * to be kept by hand. It is whatever every measured molecule shares,
       * which the generator works out for itself — on these seeds that
       * recovers the indole, the aryl sulfone and the phenyl, and on a target
       * from another family it recovers that family's own scaffold instead.
       * This is what lets the lab generate for any protein a report names
       * rather than only the one somebody thought to write down.
       *
       * It needs at least two measured molecules to have anything in common,
       * so a target with one known inhibitor generates nothing. That is the
       * right answer: with no shared part to keep, a build returns drug-like
       * rubbish that has dropped whatever made the parent work.
       */
      /*
       * What the similarity figure is worth for this target, measured.
       *
       * Taken over the measured molecules themselves: rank them by similarity
       * to the most potent, rank them by measured potency, correlate. On COX-2
       * that is rho 0.42 across 120 molecules — weak, a hint rather than a
       * prediction, and far better said than left for a reader to assume.
       *
       * A wide potency span matters and is reported with it. The same measure
       * over potent molecules alone scored 0.14, which was the narrowness of
       * that set rather than the measure.
       */
      /*
       * The measured spread, fetched once.
       *
       * Both the ranking benchmark and the potency model need the same thing:
       * molecules from weak to potent, which the run's own candidates are not,
       * being above the bar by construction. Each was fetching it separately —
       * up to nine hundred rows twice over, twenty seconds apiece, for an
       * identical answer — and the setup spent most of its time waiting on a
       * service for data it already had.
       */
      let potencySpread: { smiles: string; pchembl: number }[] = [];
      if (resolvedTargetChemblId && candidates.length > 1) {
        emitSimLabSetup(jobId, "Reading the measured potency range (ChEMBL can be slow; this may take a minute or two)");
        try {
          potencySpread = await fetchChemblPotencySpread(resolvedTargetChemblId, chemblLookup);
        } catch {
          // Without it there is no model and no benchmark, and the run says so
          // where those figures would have been.
        }
      }

      let similarityRanking: SimilarityRanking | undefined;
      if (candidates.length > 1) {
        try {
          if (potencySpread.length >= 10) similarityRanking = await runSimilarityBenchmark(potencySpread);
        } catch {
          // Without it the figure is shown bare, which is the state this
          // replaces, not a regression.
        }
      }

      /*
       * A potency model built from the target's own measurements, used to
       * predict the molecules the lab assembles, and then graded on the ones
       * that turn out to exist.
       *
       * The grading is the part that matters. Leave-one-out validation on
       * these measurements reports an RMSE near 1.1 log units, which is
       * optimistic for an obvious reason: the set is dense with analogue
       * series, so a molecule left out still has its near-twin in the training
       * data. On the first genuinely held-out molecule — CHEMBL499347, which
       * the generator proposed without being shown it — the model said pChEMBL
       * 9.95 against a measured 8.29: wrong by a factor of 46, and wrong in
       * the direction that wastes a synthesis. Every rediscovery is another
       * such test, free, so the lab keeps score against the world rather than
       * only against itself.
       */
      let activityModel: ActivityModel | undefined;
      const auditPoints: AuditPoint[] = [];

      const assessedGenerated: AssessedMolecule[] = [];
      let searchReach = "";
      if (candidates.length > 1) {
        try {
          emitSimLabSetup(jobId, `Building new molecules from ${candidates.length} measured ones`);
          const built = await runGenerateAnalogues({
            seeds: candidates.map((c) => c.smiles),
            limit: PRESET_SEARCH[preset].generated,
            cremDb: cremDbPath(),
            cremRadius: PRESET_SEARCH[preset].cremRadius,
          });
          searchReach = describeReach(built.derivedCore, built.seeds, built.method, built.cremRadius);
          /*
           * Whether each is already known, asked one at a time.
           *
           * A lookup that fails returns the same nothing as one that finds no
           * record, so a timeout used to be written up as "not in ChEMBL:
           * nobody has made or tested it". Failures now have their own verdict.
           * After three in a row it stops asking: a service that is struggling
           * is not helped by two dozen more questions, and the rest are said to
           * be unchecked rather than guessed.
           */
          let consecutiveFailures = 0;
          let asked = 0;
          for (const molecule of built.molecules) {
            /*
             * Said as it goes. This is the slowest part of setup when ChEMBL is
             * busy, up to two minutes for two dozen molecules asked one at a
             * time, and the screen used to carry on saying "Reading the
             * measured potency range" throughout, which was simply untrue.
             */
            asked += 1;
            emitSimLabSetup(
              jobId,
              `Checking whether anyone has already made each new molecule (${asked} of ${built.molecules.length})`
            );
            if (consecutiveFailures >= 3) {
              assessedGenerated.push({
                molecule,
                verdict: {
                  kind: "unchecked",
                  reason: "ChEMBL had stopped answering, so it was not asked about this one.",
                },
              });
              continue;
            }
            // Typed in full: it is assigned inside a callback, which flow analysis cannot see.
            let lookupFailure = null as SourceFailure | null;
            const known = await fetchChemblByStructure(molecule.smiles, {
              onFailure: (failure) => {
                lookupFailure = failure;
                chemblFailures.push(failure);
              },
            });
            if (known) {
              consecutiveFailures = 0;
              assessedGenerated.push({
                molecule,
                verdict: { kind: "rediscovered", chemblId: known.chemblId, url: known.url, maxPhase: known.maxPhase },
              });
            } else if (lookupFailure) {
              consecutiveFailures += 1;
              assessedGenerated.push({
                molecule,
                verdict: { kind: "unchecked", reason: `${problemFrom([lookupFailure])}` },
              });
            } else {
              consecutiveFailures = 0;
              assessedGenerated.push({ molecule, verdict: { kind: "untested" } });
            }
          }

          const spread = potencySpread;
          if (spread.length >= 20) {
            emitSimLabSetup(jobId, `Fitting a potency model to ${spread.length} measurements`);
            activityModel = await runActivityModel({
              measured: spread,
              queries: assessedGenerated.map((a) => a.molecule.smiles),
            });

            /*
             * Grade it where the answer is already known. A rediscovered
             * molecule the model was not trained on is a held-out test that
             * cost nothing to obtain.
             */
            if (activityModel.usable && resolvedTargetChemblId) {
              const trained = new Set(spread.map((m) => m.smiles));
              for (const assessed of assessedGenerated) {
                if (assessed.verdict.kind !== "rediscovered") continue;
                if (trained.has(assessed.molecule.smiles)) continue;
                const predicted = activityModel.predictions.find(
                  (q) => q.smiles === assessed.molecule.smiles
                )?.predictedPchembl;
                if (predicted === null || predicted === undefined) continue;
                const measured = await fetchChemblPotencyAgainst(
                  assessed.verdict.chemblId,
                  resolvedTargetChemblId
                );
                if (!measured) continue;
                const point = auditPoint(assessed.verdict.chemblId, predicted, measured.potencyNm);
                if (point) auditPoints.push(point);
              }
            }
          }
        } catch {
          // A generator that cannot run leaves the measured molecules and the
          // model search exactly as they were. It is an addition, not a
          // dependency, and a run without it is still a run.
        }
      }

      /*
       * Every molecule this run will show, drawn once.
       *
       * The lab has had these structures as SMILES all along and never showed
       * one, which asks a chemist to do in their head what the toolkit does in
       * a millisecond and gives a non-chemist nothing at all. An assembled
       * molecule is drawn against the measured one it came from, so the atoms
       * that changed are picked out.
       *
       * Keyed by the change's own words, which is what the panel carries. A
       * structure that cannot be drawn is simply absent: the attempt still
       * reads, it just has no picture.
       */
      const drawings: Record<string, string> = {};
      if (candidates.length > 0 && capabilities.canCheminfo) {
        try {
          const parent = candidates[0]?.smiles;
          const wanted = [
            ...candidates.map((c) => ({
              change: `Use ${c.chemblId}, measured at ${c.potencyNm} nM against ${moleculeTargetName}`,
              smiles: c.smiles,
              parent: undefined as string | undefined,
            })),
            ...assessedGenerated.map((a) => ({
              change: `Synthesise and test ${a.molecule.smiles}`,
              smiles: a.molecule.smiles,
              parent,
            })),
          ];
          emitSimLabSetup(jobId, "Drawing the structures");
          const drawn = await runMoleculeDrawings(
            wanted.map((w) => ({ smiles: w.smiles, parent: w.parent })),
            { width: 230, height: 140 }
          );
          drawn.forEach((drawing, index) => {
            const target = wanted[index];
            if (target && drawing.svg) drawings[target.change] = drawing.svg;
          });
        } catch {
          // No pictures is a lesser result than no run: the attempts still
          // carry their words, their measurements and their provenance.
        }
      }

      /*
       * What the panel is told about its sources: the toolkits from the
       * capability check, and ChEMBL from whether it actually answered.
       */
      const chemblStanding = describeChemblStanding({ failures: chemblFailures, origins: chemblOrigins });
      const labState = {
        ...capabilities,
        chemblAsked: Boolean(gene && capabilities.canCheminfo),
        chemblAnswered: candidates.length > 0,
        chemblCopyNote: chemblStanding.copyNote,
        chemblProblem: chemblStanding.problem,
        /*
         * Molecules were found but there is nothing to fit a potency model on.
         * Without this line the prediction simply vanished from every molecule
         * and nothing said why.
         */
        potencyProblem:
          candidates.length > 1 && potencySpread.length === 0
            ? `The measured potency range could not be read, so no potency is predicted. ${problemFrom(chemblFailures)}`
            : null,
      };

      /*
       * What a molecule has to clear. Potency is not among them: every
       * candidate is already past the bar the query asked for, so scoring it
       * again would reward the search for its own filter. These are the
       * properties that decide whether a potent molecule is a medicine.
       */
      const moleculeTargets = moleculeTargetName
        ? [
            {
              id: "mol-qed",
              metric: "Drug-likeness (QED)",
              comparator: ">=" as const,
              value: 0.5,
              unit: "",
              seededFrom: "a QED of 0.5 or better is the usual bar for an orally administered small molecule",
            },
            {
              id: "mol-oral",
              metric: "Oral absorption rule breaks",
              comparator: "<=" as const,
              value: 0,
              unit: "",
              seededFrom: "Lipinski and Veber together, since a molecule that passes one and fails the other has not passed",
            },
            {
              id: "mol-alerts",
              metric: "Structural alerts",
              comparator: "<=" as const,
              value: 0,
              unit: "",
              seededFrom: "substructures known to interfere with assays or to carry toxicity",
            },
            ...(offTargetGene
              ? [
                  {
                    id: "mol-selectivity",
                    metric: `Selectivity over ${offTargetGene.name}`,
                    comparator: ">=" as const,
                    value: 100,
                    unit: "fold",
                    seededFrom: `${moleculeTargetName} is the target; ${offTargetGene.name} is the one to avoid, and this family is judged on the gap`,
                  },
                ]
              : []),
          ]
        : [];

      /*
       * What the lab aims at.
       *
       * Not the report's thresholds directly: those are judged on a median,
       * and a design whose median just clears a target misses it in nearly
       * half the trials. The lab aims instead at the share of trials meeting
       * each threshold, so "met" means the design held up in 95 of every 100
       * runs of the model rather than on average. The threshold itself is
       * unchanged and still shown; this is about how surely it is reached.
       */
      const confidenceTargets = (simModel?.requirements ?? []).map((r, index) => ({
        id: `confidence-${index + 1}`,
        metric: confidenceMetric(r.label),
        comparator: ">=" as const,
        value: CONFIDENCE,
        unit: "%",
        seededFrom: `${r.label}: ${r.op} ${r.target}${r.unit ? ` ${r.unit}` : ""}, from the report's numerical model`,
      }));

      /*
       * What the design already commits to.
       *
       * Attempts used to each start from the untouched model, so a commitment
       * that fixed one target was dropped by the next attempt aiming at
       * another: the lab reached 100% on onset, then spent its remaining
       * attempts on the price cap with onset back at its original spread, and
       * reported no way through. An engineer does not undo last week's work to
       * start this week's, so a commitment that helped is carried forward and
       * added to, and the change an attempt reports is the whole design.
       */
      let committed: InputCommitment[] = [];

      const labPropose: SimLabProposer = ({ targets: unmetTargets, round }) => {
        const out: SimLabProposal[] = [];

        /*
         * A molecule per round, most potent first, while any molecular target
         * is unmet. One per round rather than all at once because each costs
         * an RDKit run and a network call, and the cascade is meant to spend
         * the cheap attempts before the dear ones.
         */
        const molecularUnmet = unmetTargets.some((t) => t.id.startsWith("mol-"));
        if (molecularUnmet && moleculeTargetName) {
          const candidate = candidates[round];
          /*
           * Both kinds in the same round, measured named first.
           *
           * Queueing every measured molecule ahead of the first assembled one
           * starved the assembled entirely, twice: the proposer offers one
           * molecule a round, so the gate was as many rounds deep as there
           * were candidates, and the run reached its no-improvement stop
           * first. Six candidates meant 72 attempts with not one assembled
           * structure among them.
           *
           * Precedence belongs in how they are ranked and read, which
           * rankGenerated and the archive already handle, not in whether they
           * are tried at all. A molecule nobody has made still has to be
           * measured before anyone can see it is worth nothing.
           */
          /*
           * A batch a round, sized by effort, because one a round made the
           * raised build limits unreachable: standard builds 24 molecules and
           * a run of 78 attempts covers about 13 rounds, so 6 were ever tried
           * and overnight's 120 would have been hopeless. Batched evaluation
           * is also how the literature runs these searches — a fixed oracle
           * budget spent in rounds, not one molecule at a time.
           */
          const perRound = PRESET_SEARCH[preset].perRound;
          for (const assembled of assessedGenerated.slice(round * perRound, (round + 1) * perRound)) {
            if (assembled) {
              const change = `Synthesise and test ${assembled.molecule.smiles}`;
              generated.set(change, assembled);
              out.push({
                change,
                why:
                  `${searchReach} ` +
                  describeGenerated(assembled, similarityRanking) +
                  describePrediction(
                    activityModel?.predictions.find((q) => q.smiles === assembled.molecule.smiles),
                    activityModel,
                    summariseAudit(auditPoints)
                  ),
                cell: {
                  blocker: `${moleculeTargetName} potency`,
                  mechanism:
                    assembled.verdict.kind === "rediscovered"
                      ? `assembled, already known as ${assembled.verdict.chemblId}`
                      : assembled.verdict.kind === "unchecked"
                        ? "assembled, not checked"
                        : "assembled, untested",
                  costBand: "high" as const,
                },
              });
            }
          }
          if (candidate) {
            const [proposal] = proposeMolecules([candidate], moleculeTargetName);
            if (proposal) {
              molecules.set(proposal.change, candidate);
              out.push({
                change: proposal.change,
                why: proposal.why,
                cell: {
                  blocker: `${moleculeTargetName} potency`,
                  mechanism: candidate.chemblId,
                  costBand: "low" as const,
                },
              });
            }
          }
        }

        /*
         * And the model moves, in the same round rather than after the
         * molecules are done.
         *
         * Returning only molecules while any molecular target was unmet
         * starved the other axis completely: selectivity here is unmeasured
         * and can never be met, so "unmet" never cleared, and a run spent all
         * its attempts on chemistry while onset and price went untouched and
         * were reported as nothing having been measured. The two axes answer
         * different questions and neither waits for the other.
         */
        if (!simModel) return out;
        const unmet = simModel.requirements.filter((r) =>
          unmetTargets.some((t) => t.metric === confidenceMetric(r.label))
        );
        const modelProposals = proposeCommitments(simModel, unmet, round).map((raw) => {
          // Anything already committed stays, unless this proposal speaks to
          // the same quantity, in which case the newer commitment wins.
          const merged = [
            ...committed.filter((c) => !raw.commitments.some((n) => n.input === c.input)),
            ...raw.commitments,
          ];
          // Named by the whole design, so the words match the figures.
          const proposal = { ...raw, change: describeCommitments(merged), commitments: merged };
          proposals.set(proposal.change, proposal);
          return {
            change: proposal.change,
            why: proposal.why,
            cell: {
              blocker: unmet[0]?.label ?? "the design",
              mechanism: proposal.commitments.map((c) => c.label).join(" + "),
              costBand:
                proposal.commitments.length === 1
                  ? ("low" as const)
                  : proposal.commitments.length === 2
                    ? ("medium" as const)
                    : ("high" as const),
            },
          };
        });

        return [...out, ...modelProposals];
      };

      /*
       * The return type is written out, not inferred.
       *
       * The web build compiles this file against an Electron shim with strict
       * off, where `null` widens to `any`: the measurement literals below stop
       * matching their discriminated union, the inferred function type stops
       * being assignable, and the whole thing fails there while passing the
       * desktop typecheck. Annotating it checks each return against the target
       * directly, which is correct under both settings.
       */
      const labStageRun: SimLabCascadeStageRun = async (
        stage,
        context
      ): Promise<SimLabStageOutcome> => {
        const assembled = generated.get(context.change);
        if (assembled) {
          if (stage !== "rdkit") {
            return { stage, verdict: "unavailable", reason: `${stage} is not used for a molecule`, measurements: [] };
          }
          let chem;
          try {
            chem = await runCheminfo(assembled.molecule.smiles);
          } catch (error) {
            return {
              stage,
              verdict: "unavailable",
              reason: `the chemistry toolkit could not read the assembled structure: ${String(
                error instanceof Error ? error.message : error
              )}`,
              measurements: [],
            };
          }
          /*
           * The computed properties are real and are reported. Potency is not
           * among them and must not be: nobody has run an assay on this
           * molecule, and a similarity figure is a comparison of shape. Every
           * target that depends on a measurement therefore arrives unmeasured,
           * which is the truth about a structure that has never been made.
           */
          const breaks = chem.lipinskiBreaks.length + chem.veberBreaks.length;
          return {
            stage,
            verdict: "pass",
            measurements: [
              {
                measured: true as const,
                name: "Drug-likeness (QED)",
                value: chem.qedDrugLikeness,
                unit: "",
                provenance: "cheminfo" as const,
              },
              {
                measured: true as const,
                name: "Oral absorption rule breaks",
                value: breaks,
                unit: "",
                provenance: "cheminfo" as const,
              },
              {
                measured: true as const,
                name: "Structural alerts",
                value: chem.structuralAlerts.length,
                unit: "",
                provenance: "cheminfo" as const,
              },
              ...(offTargetGene
                ? [
                    {
                      measured: false as const,
                      name: `Selectivity over ${offTargetGene.name}`,
                      value: null,
                      unit: "fold",
                      provenance:
                        `not measured: nothing has been assayed on this structure, against ${offTargetGene.name} or anything else` as SimLabNotMeasured,
                    },
                  ]
                : []),
            ],
          };
        }

        const molecule = molecules.get(context.change);
        if (molecule) {
          if (stage !== "rdkit") {
            return { stage, verdict: "unavailable", reason: `${stage} is not used for a molecule`, measurements: [] };
          }
          let chem;
          try {
            chem = await runCheminfo(molecule.smiles);
          } catch (error) {
            // The toolkit failing is not the molecule failing. Say which.
            return {
              stage,
              verdict: "unavailable",
              reason: `the chemistry toolkit could not read ${molecule.chemblId}: ${String(
                error instanceof Error ? error.message : error
              )}`,
              measurements: [],
            };
          }
          let offTarget: OffTarget | undefined;
          if (offTargetGene?.chemblId) {
            const measured = await fetchChemblPotencyAgainst(molecule.chemblId, offTargetGene.chemblId);
            offTarget = { name: offTargetGene.name, potencyNm: measured?.potencyNm ?? null };
          }
          /*
           * Passed straight through, with no rebuilding.
           *
           * A molecule measurement now carries the same `measured` flag the
           * lab's own type does, so the two line up and the copy that used to
           * sit here was only an opportunity to get it wrong — which it duly
           * took: it rebuilt each object behind a `value === null` test, and
           * the web build compiles this file with strict off, where that test
           * narrows nothing and every provenance kept its full union.
           */
          const measurements: SimLabMeasurement[] = measureMolecule(
            molecule,
            chem,
            moleculeTargetName ?? "the target",
            offTarget
          );
          /*
           * No prose here. A stage outcome carries measurements, and the one
           * that matters most — selectivity nobody has published — is already
           * among them as an absence with its reason, which the panel shows.
           * An earlier draft attached a sentence to this object and cast the
           * result; the field does not exist on the type, so the cast was
           * hiding the fact that the sentence went nowhere.
           */
          return { stage, verdict: "pass", measurements };
        }
        if (stage !== "monte-carlo") {
          return { stage, verdict: "unavailable", reason: `${stage} is not used by this lab`, measurements: [] };
        }
        const proposal = simModel ? proposals.get(context.change) : undefined;
        if (!simModel || !proposal) {
          return {
            stage,
            verdict: "unavailable",
            reason: "not measured: this report carries no numerical model to re-run",
            measurements: [],
          };
        }
        const { measurements } = measureProposal(simModel, proposal);
        return {
          stage,
          verdict: "pass",
          measurements: measurements.map((m) => ({ measured: true as const, ...m })),
        };
      };

      const control: SimLabControl = { want: null };
      simlabJobs.set(run.id, control);
      const levers = seeded.designConstraints.map((c) => c.routeAround).filter(Boolean);

      // Started, not awaited: the renderer gets the job straight back and
      // follows the run through simlab:events.
      void (async () => {
        try {
          const result = await runSimLabJob({
            jobId: run.id,
            projectId,
            targets: [...confidenceTargets, ...moleculeTargets],
            levers,
            caps: PRESET_CAPS[preset],
            run: labStageRun,
            control: () => control.want,
            propose: labPropose,
            onAttempt: (attempt) => {
              if (attempt.decision === "keep") {
                const kept = proposals.get(attempt.change);
                if (kept) committed = kept.commitments;
              }
              appendSimLabAttempt(db, attempt);
            },
            onCheckpoint: (checkpoint, metrics) => saveSimLabCheckpoint(db, run.id, checkpoint, metrics),
            onProgress: (state) =>
              emitSimLabStatus(
                toPanelStatus({
                  jobId: run.id,
                  state: control.want === "pause" ? "paused" : "running",
                  stopReason: null,
                  targets: seeded.targets,
                  attempts: state.attempts,
                  archive: state.archive,
                  bestSoFarAttemptId: state.bestSoFar.attemptId,
                  bestSoFarDistances: state.bestSoFar.distances,
                  caps: PRESET_CAPS[preset],
                  budgetsUsed: state.budgetsUsed,
                  elapsedMs: state.budgetsUsed.wallClockMs,
                  labsAvailable: labsAvailable(labState),
                  drawings,
                  labsMissing: labsMissing(labState),
                })
              ),
          });
          if (result.paused) {
            updateSimLabStatus(db, run.id, "paused");
          } else if (result.stopReason) {
            completeSimLabRun(db, run.id, { stopReason: result.stopReason });
          }
          emitSimLabStatus(
            toPanelStatus({
              jobId: run.id,
              state: result.paused ? "paused" : "stopped",
              stopReason: result.stopReason,
              targets: seeded.targets,
              attempts: result.attempts,
              archive: result.archive,
              bestSoFarAttemptId: result.bestSoFar.attemptId,
              bestSoFarDistances: result.bestSoFar.distances,
              caps: PRESET_CAPS[preset],
              budgetsUsed: result.budgetsUsed,
              elapsedMs: result.budgetsUsed.wallClockMs,
              labsAvailable: labsAvailable(labState),
              drawings,
              labsMissing: labsMissing(labState),
            })
          );
        } catch (error) {
          completeSimLabRun(db, run.id, {
            error: scrubSecrets(error instanceof Error ? error.message : String(error)),
          });
        } finally {
          simlabJobs.delete(run.id);
        }
      })();

      // Returned in the panel's shape so the renderer needs no cast: a cast
      // here is what left job.targets undefined and blanked the page.
      return toPanelJob({
        id: run.id,
        projectId,
        goal: report.payload.summary ?? "this idea",
        targets: [...confidenceTargets, ...moleculeTargets],
        caps: PRESET_CAPS[preset],
        createdAt: new Date().toISOString(),
      });
    }
  );

  const setSimLabWant = (runId: string, want: "pause" | "stop") => {
    if (!runId) throw new Error("A Simulator Lab run id is required.");
    const control = simlabJobs.get(runId);
    if (control) control.want = want;
    return getSimLabRun(db, runId);
  };

  ipcMain.handle(SIMLAB_PAUSE, (_event, runId: string) => setSimLabWant(runId, "pause"));
  ipcMain.handle(SIMLAB_STOP, (_event, runId: string) => setSimLabWant(runId, "stop"));

  ipcMain.handle(SIMLAB_RESUME, (_event, runId: string) => {
    if (!runId) throw new Error("A Simulator Lab run id is required.");
    const existing = getSimLabRun(db, runId);
    if (!existing) throw new Error("That Simulator Lab run no longer exists.");
    // Resuming a run that is still in this process is just un-pausing it.
    const control = simlabJobs.get(runId);
    if (control) {
      control.want = null;
      return updateSimLabStatus(db, runId, "running");
    }
    return existing;
  });

  ipcMain.handle(SIMLAB_GET, (_event, runId: string) => {
    if (!runId) throw new Error("A Simulator Lab run id is required.");
    const run = getSimLabRun(db, runId);
    return run ? { run, attempts: listSimLabAttempts(db, runId) } : null;
  });

  ipcMain.handle(SIMLAB_LIST, (_event, projectId: string) => {
    if (!projectId) throw new Error("A project id is required.");
    return listSimLabRuns(db, projectId);
  });

  ipcMain.handle("grok:status", async () => {
    const config = loadConfig();
    return grokStatus({
      auth: config.grokAuth === "api-key" ? "api-key" : "cli",
      apiKey: config.grokApiKey,
      binPath: config.grokBin,
    });
  });

  ipcMain.handle(
    "media:generate-video",
    async (
      _event,
      payload: { projectId: string; jobId: string; prompt?: string; label?: string; durationS?: number }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      const report = getReportByJob(db, jobId) ?? getLatestReport(db, projectId);
      const subject = report?.payload.summary ?? "the invention";
      const prompt =
        typeof payload?.prompt === "string" && payload.prompt.trim()
          ? payload.prompt.trim()
          : `A short cinematic concept clip of: ${subject}. The product shown working in a realistic setting, slow camera move, studio-quality lighting, real-world materials, no text or labels.`;
      const config = loadConfig();
      try {
        const video = await generateGrokVideo(prompt, {
          auth: config.grokAuth === "api-key" ? "api-key" : "cli",
          apiKey: config.grokApiKey,
          binPath: config.grokBin,
          durationS: typeof payload?.durationS === "number" ? payload.durationS : 8,
        });
        const extension = video.mime === "video/webm" ? "webm" : video.mime === "video/quicktime" ? "mov" : "mp4";
        const fileName = `concept-video-${fileToken(jobId, "job id")}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
        const filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
        fs.writeFileSync(filePath, video.buffer, { flag: "wx" });
        return saveReportMedia(db, {
          projectId,
          jobId,
          kind: "video",
          label: payload?.label ?? "Concept video (Grok)",
          mime: video.mime,
          filePath,
        });
      } catch (error) {
        // SR-65: an error from xAI or the CLI can repeat the key it was given.
        throw new Error(scrubSecrets(error instanceof Error ? error.message : String(error)));
      }
    }
  );

  ipcMain.handle(
    "simulation:generate-infographic",
    async (_event, payload: { projectId: string; jobId: string; label?: string }) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      return generateSimulationInfographicMedia(projectId, jobId, payload?.label);
    }
  );

  ipcMain.handle(
    "simulation:export-bom",
    async (
      _event,
      payload: { projectId: string; jobId: string; format?: "csv" | "json" }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      const report =
        getReportByJob(db, jobId) ??
        getLatestReport(db, projectId);
      const materials = report?.payload.simulation?.materials ?? [];
      if (!materials.length) {
        throw new Error("No BOM materials available for export.");
      }
      const exportDir = path.join(app.getPath("userData"), "exports");
        const format = payload?.format === "json" ? "json" : "csv";
      const filePath = writablePathInside(userDataDir(), exportDir, `bom-${fileToken(jobId, "job id")}-${Date.now()}.${format}`);
      if (format === "json") {
        fs.writeFileSync(
          filePath,
          JSON.stringify({ materials }, null, 2),
          "utf8"
        );
      } else {
        const header = "item,quantity,criticality,notes";
        const rows = materials.map((item) => {
          const values = [
            item.item,
            item.quantity,
            item.criticality ?? "",
            item.notes ?? "",
          ].map((value) => `"${String(value).replace(/\"/g, '""')}"`);
          return values.join(",");
        });
        fs.writeFileSync(filePath, [header, ...rows].join("\n"), "utf8");
      }
      return filePath;
    }
  );

  ipcMain.handle(
    "simulation:generate-build-plan",
    async (
      _event,
      payload: { projectId: string; jobId: string }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      if (!projectId || !jobId) {
        throw new Error("Project and job id are required.");
      }
      const report =
        getReportByJob(db, jobId) ??
        getLatestReport(db, projectId);
      const parsed = getParsedIdea(db, projectId);
      if (!report || !parsed) {
        throw new Error("Report or parsed idea missing.");
      }
      const config = loadConfig();
        await prepareClaudeSignin(config);
      const llm = resolveLlm(config, { model: config.simulationModel });
      const shouldUseAi = Boolean(llm) && !config.useMockAgents;
      const client = shouldUseAi && llm
        ? createLLMClient({
            provider: llm.provider,
            apiKey: llm.apiKey,
            model: llm.model,
            baseUrl: llm.baseUrl,
          })
        : null;
      const simulation = report.payload.simulation;
      const materialText = simulation?.materials?.map(
        (item) => `${item.item} (${item.quantity})`
      );
      const prompt = `You are creating a build brief for a civilian invention. Return JSON only:
{
  "steps": string[],
  "timeline": { "label": string, "duration_weeks": number, "critical": boolean, "deliverable": string, "depends_on": string[] }[],
  "budget": { "currency": "USD", "low": number, "medium": number, "high": number, "notes": string[] },
  "compliance": string[],
  "risk_burndown": { "stage": string, "risk_remaining": number, "note": string }[],
  "supplier_scout": { "category": string, "lead_time_weeks": number, "notes": string, "vendors": string[] }[],
  "executive_brief": {
    "verdict_summary": string,
    "funding_ask_low": number,
    "funding_ask_high": number,
    "currency": "USD",
    "risk_map": { "category": string, "severity": "low|medium|high", "note": string }[],
    "slide_deck": { "title": string, "bullets": string[] }[]
  },
  "competitive_intel": { "players": string[], "differentiators": string[], "price_bands": string[] },
  "hiring_plan": { "phase": string, "roles": string[], "headcount": number }[],
  "budget_burn": { "phase": string, "monthly_burn": number, "notes": string }[],
  "scenario_analysis": { "best_case": string, "expected_case": string, "worst_case": string, "sensitivities": string[] },
  "go_to_market": {
    "positioning": string,
    "target_segments": string[],
    "channels": string[],
    "launch_plan": string[],
    "marketing_assets": string[],
    "sales_motion": string[],
    "partnerships": string[],
    "success_metrics": string[]
  },
  "pricing_strategy": {
    "model": string,
    "tiers": string[],
    "rationale": string,
    "target_margins": string[]
  },
  "revenue_model": {
    "streams": string[],
    "unit_economics": string[],
    "break_even": string
  },
  "operations_plan": {
    "manufacturing": string[],
    "qa": string[],
    "logistics": string[],
    "support": string[]
  },
  "assumption_map": {
    "assumption": string,
    "impact": "low|medium|high",
    "confidence": number,
    "evidence_ids": string[],
    "mitigation": string
  }[],
  "ip_strategy": {
    "summary": string,
    "claim_themes": string[],
    "filing_plan": string[],
    "risks": string[]
  }
}
Provide 6-10 steps. Keep it high-level (planning, validation, compliance, procurement, staging). Do not include step-by-step construction or formulas.
Timeline stages should map to the steps and include durations in weeks. Mark critical path stages with critical=true.
Budget is a rough order-of-magnitude envelope, not a quote.
Compliance checklist should be general (safety, regulatory, IP, data, environment).
Risk burndown should start higher and decrease with each major stage, 0-100 scale.
Executive brief should summarize verdict, funding ask, top risks, and provide 3 slide bullets.
Competitive intel should list closest players, key differentiators, and rough price bands.
Hiring plan should outline roles and headcount by phase.
Budget burn should estimate monthly burn per phase.
Scenario analysis should include best/expected/worst with sensitivities.
Go-to-market should cover positioning, target segments, channels, launch plan, marketing assets, sales motion, partnerships, and success metrics.
Pricing strategy should outline model, tiers, rationale, and target margins.
Revenue model should include revenue streams, unit economics, and break-even expectations.
Operations plan should cover manufacturing, QA, logistics, and support readiness.
Assumption map should tie assumptions to evidence IDs and include confidence and mitigation.
IP strategy should be high-level only (not legal advice).

Idea: ${parsed.title}
Summary: ${report.payload.summary}
Recommended path: ${simulation?.recommendedPath ?? "N/A"}
Constraints: ${(parsed.constraints ?? []).join(", ") || "none"}
Materials: ${materialText?.join(", ") || "TBD"}
Validation plan: ${(simulation?.validationPlan ?? []).join("; ") || "TBD"}
Parameter sweep: ${(simulation?.parameterSweep ?? []).join("; ") || "TBD"}`;
      let response = "";
      if (client) {
        try {
          response = await client.chat([
            { role: "system", content: "Return JSON only." },
            { role: "user", content: prompt },
          ]);
        } catch {
          response = "";
        }
      }
      let steps: string[] = [];
      let timeline: {
        label: string;
        durationWeeks?: number;
        critical?: boolean;
        deliverable?: string;
        dependsOn?: string[];
      }[] = [];
      let budget: {
        currency?: string;
        low?: number;
        medium?: number;
        high?: number;
        notes?: string[];
      } | null = null;
      let compliance: string[] = [];
      let riskBurndown: { stage: string; riskRemaining: number; note?: string }[] = [];
      let supplierScout: {
        category: string;
        leadTimeWeeks?: number;
        notes?: string;
        vendors?: string[];
      }[] = [];
      let executiveBrief: {
        verdictSummary: string;
        fundingAsk?: { currency?: string; low?: number; high?: number };
        riskMap?: { category: string; severity: "low" | "medium" | "high"; note?: string }[];
        slideDeck?: { title: string; bullets: string[] }[];
      } | undefined;
      let competitiveIntel: {
        players: string[];
        differentiators: string[];
        priceBands: string[];
      } | undefined;
      let hiringPlan: { phase: string; roles: string[]; headcount: number }[] = [];
      let budgetBurn: { phase: string; monthlyBurn?: number; notes?: string }[] = [];
      let scenarioAnalysis: {
        bestCase: string;
        expectedCase: string;
        worstCase: string;
        sensitivities: string[];
      } | undefined;
      let goToMarket: {
        positioning?: string;
        targetSegments?: string[];
        channels?: string[];
        launchPlan?: string[];
        marketingAssets?: string[];
        salesMotion?: string[];
        partnerships?: string[];
        successMetrics?: string[];
      } | undefined;
      let pricingStrategy: {
        model?: string;
        tiers?: string[];
        rationale?: string;
        targetMargins?: string[];
      } | undefined;
      let revenueModel: {
        streams?: string[];
        unitEconomics?: string[];
        breakEven?: string;
      } | undefined;
      let operationsPlan: {
        manufacturing?: string[];
        qa?: string[];
        logistics?: string[];
        support?: string[];
      } | undefined;
      let assumptionMap: AssumptionMapEntry[] = [];
      let ipStrategy: {
        summary: string;
        claimThemes: string[];
        filingPlan: string[];
        risks: string[];
      } | undefined;
      try {
        const parsedJson = JSON.parse(response) as {
          steps?: string[];
          timeline?: {
            label?: string;
            duration_weeks?: number;
            critical?: boolean;
            deliverable?: string;
            depends_on?: string[];
          }[];
          budget?: {
            currency?: string;
            low?: number;
            medium?: number;
            high?: number;
            notes?: string[];
          };
          compliance?: string[];
          risk_burndown?: { stage?: string; risk_remaining?: number; note?: string }[];
          supplier_scout?: {
            category?: string;
            lead_time_weeks?: number;
            notes?: string;
            vendors?: string[];
          }[];
          executive_brief?: {
            verdict_summary?: string;
            funding_ask_low?: number;
            funding_ask_high?: number;
            currency?: string;
            risk_map?: { category?: string; severity?: "low" | "medium" | "high"; note?: string }[];
            slide_deck?: { title?: string; bullets?: string[] }[];
          };
          competitive_intel?: {
            players?: string[];
            differentiators?: string[];
            price_bands?: string[];
          };
          hiring_plan?: { phase?: string; roles?: string[]; headcount?: number }[];
          budget_burn?: { phase?: string; monthly_burn?: number; notes?: string }[];
          scenario_analysis?: {
            best_case?: string;
            expected_case?: string;
            worst_case?: string;
            sensitivities?: string[];
          };
          go_to_market?: {
            positioning?: string;
            target_segments?: string[];
            channels?: string[];
            launch_plan?: string[];
            marketing_assets?: string[];
            sales_motion?: string[];
            partnerships?: string[];
            success_metrics?: string[];
          };
          pricing_strategy?: {
            model?: string;
            tiers?: string[];
            rationale?: string;
            target_margins?: string[];
          };
          revenue_model?: {
            streams?: string[];
            unit_economics?: string[];
            break_even?: string;
          };
          operations_plan?: {
            manufacturing?: string[];
            qa?: string[];
            logistics?: string[];
            support?: string[];
          };
          assumption_map?: {
            assumption?: string;
            impact?: "low" | "medium" | "high";
            confidence?: number;
            evidence_ids?: string[];
            mitigation?: string;
          }[];
          ip_strategy?: {
            summary?: string;
            claim_themes?: string[];
            filing_plan?: string[];
            risks?: string[];
          };
        };
        steps = Array.isArray(parsedJson.steps) ? parsedJson.steps : [];
        timeline = Array.isArray(parsedJson.timeline)
          ? parsedJson.timeline
              .filter((item) => item && item.label)
              .map((item) => ({
                label: String(item.label ?? ""),
                durationWeeks:
                  typeof item.duration_weeks === "number"
                    ? item.duration_weeks
                    : undefined,
                critical: Boolean(item.critical),
                deliverable: item.deliverable ? String(item.deliverable) : undefined,
                dependsOn: Array.isArray(item.depends_on)
                  ? item.depends_on.map((entry) => String(entry))
                  : undefined,
              }))
          : [];
        budget = parsedJson.budget ?? null;
        compliance = Array.isArray(parsedJson.compliance) ? parsedJson.compliance : [];
        riskBurndown = Array.isArray(parsedJson.risk_burndown)
          ? parsedJson.risk_burndown
              .filter((item) => item && item.stage)
              .map((item) => ({
                stage: String(item.stage ?? ""),
                riskRemaining:
                  typeof item.risk_remaining === "number"
                    ? item.risk_remaining
                    : 0,
                note: item.note ? String(item.note) : undefined,
              }))
          : [];
        supplierScout = Array.isArray(parsedJson.supplier_scout)
          ? parsedJson.supplier_scout
              .filter((item) => item && item.category)
              .map((item) => ({
                category: String(item.category ?? ""),
                leadTimeWeeks:
                  typeof item.lead_time_weeks === "number"
                    ? item.lead_time_weeks
                    : undefined,
                notes: item.notes ? String(item.notes) : undefined,
                vendors: Array.isArray(item.vendors)
                  ? item.vendors.map((entry) => String(entry))
                  : undefined,
              }))
          : [];
        if (parsedJson.executive_brief) {
          executiveBrief = {
            verdictSummary: String(parsedJson.executive_brief.verdict_summary ?? ""),
            fundingAsk: {
              currency: parsedJson.executive_brief.currency ?? "USD",
              low: parsedJson.executive_brief.funding_ask_low,
              high: parsedJson.executive_brief.funding_ask_high,
            },
            riskMap: Array.isArray(parsedJson.executive_brief.risk_map)
              ? parsedJson.executive_brief.risk_map
                  .filter((item) => item && item.category)
                  .map((item) => ({
                    category: String(item.category ?? ""),
                    severity: (item.severity ?? "medium") as "low" | "medium" | "high",
                    note: item.note ? String(item.note) : undefined,
                  }))
              : [],
            slideDeck: Array.isArray(parsedJson.executive_brief.slide_deck)
              ? parsedJson.executive_brief.slide_deck
                  .filter((item) => item && item.title)
                  .map((item) => ({
                    title: String(item.title ?? ""),
                    bullets: Array.isArray(item.bullets)
                      ? item.bullets.map((bullet) => String(bullet))
                      : [],
                  }))
              : [],
          };
        }
        if (parsedJson.competitive_intel) {
          competitiveIntel = {
            players: Array.isArray(parsedJson.competitive_intel.players)
              ? parsedJson.competitive_intel.players.map((item) => String(item))
              : [],
            differentiators: Array.isArray(parsedJson.competitive_intel.differentiators)
              ? parsedJson.competitive_intel.differentiators.map((item) => String(item))
              : [],
            priceBands: Array.isArray(parsedJson.competitive_intel.price_bands)
              ? parsedJson.competitive_intel.price_bands.map((item) => String(item))
              : [],
          };
        }
        hiringPlan = Array.isArray(parsedJson.hiring_plan)
          ? parsedJson.hiring_plan
              .filter((item) => item && item.phase)
              .map((item) => ({
                phase: String(item.phase ?? ""),
                roles: Array.isArray(item.roles)
                  ? item.roles.map((role) => String(role))
                  : [],
                headcount: typeof item.headcount === "number" ? item.headcount : 0,
              }))
          : [];
        budgetBurn = Array.isArray(parsedJson.budget_burn)
          ? parsedJson.budget_burn
              .filter((item) => item && item.phase)
              .map((item) => ({
                phase: String(item.phase ?? ""),
                monthlyBurn:
                  typeof item.monthly_burn === "number"
                    ? item.monthly_burn
                    : undefined,
                notes: item.notes ? String(item.notes) : undefined,
              }))
          : [];
        if (parsedJson.scenario_analysis) {
          scenarioAnalysis = {
            bestCase: String(parsedJson.scenario_analysis.best_case ?? ""),
            expectedCase: String(parsedJson.scenario_analysis.expected_case ?? ""),
            worstCase: String(parsedJson.scenario_analysis.worst_case ?? ""),
            sensitivities: Array.isArray(parsedJson.scenario_analysis.sensitivities)
              ? parsedJson.scenario_analysis.sensitivities.map((item) => String(item))
              : [],
          };
        }
        if (parsedJson.go_to_market) {
          goToMarket = {
            positioning: parsedJson.go_to_market.positioning
              ? String(parsedJson.go_to_market.positioning)
              : undefined,
            targetSegments: Array.isArray(parsedJson.go_to_market.target_segments)
              ? parsedJson.go_to_market.target_segments.map((item) => String(item))
              : [],
            channels: Array.isArray(parsedJson.go_to_market.channels)
              ? parsedJson.go_to_market.channels.map((item) => String(item))
              : [],
            launchPlan: Array.isArray(parsedJson.go_to_market.launch_plan)
              ? parsedJson.go_to_market.launch_plan.map((item) => String(item))
              : [],
            marketingAssets: Array.isArray(parsedJson.go_to_market.marketing_assets)
              ? parsedJson.go_to_market.marketing_assets.map((item) => String(item))
              : [],
            salesMotion: Array.isArray(parsedJson.go_to_market.sales_motion)
              ? parsedJson.go_to_market.sales_motion.map((item) => String(item))
              : [],
            partnerships: Array.isArray(parsedJson.go_to_market.partnerships)
              ? parsedJson.go_to_market.partnerships.map((item) => String(item))
              : [],
            successMetrics: Array.isArray(parsedJson.go_to_market.success_metrics)
              ? parsedJson.go_to_market.success_metrics.map((item) => String(item))
              : [],
          };
        }
        if (parsedJson.pricing_strategy) {
          pricingStrategy = {
            model: parsedJson.pricing_strategy.model
              ? String(parsedJson.pricing_strategy.model)
              : undefined,
            tiers: Array.isArray(parsedJson.pricing_strategy.tiers)
              ? parsedJson.pricing_strategy.tiers.map((item) => String(item))
              : [],
            rationale: parsedJson.pricing_strategy.rationale
              ? String(parsedJson.pricing_strategy.rationale)
              : undefined,
            targetMargins: Array.isArray(parsedJson.pricing_strategy.target_margins)
              ? parsedJson.pricing_strategy.target_margins.map((item) => String(item))
              : [],
          };
        }
        if (parsedJson.revenue_model) {
          revenueModel = {
            streams: Array.isArray(parsedJson.revenue_model.streams)
              ? parsedJson.revenue_model.streams.map((item) => String(item))
              : [],
            unitEconomics: Array.isArray(parsedJson.revenue_model.unit_economics)
              ? parsedJson.revenue_model.unit_economics.map((item) => String(item))
              : [],
            breakEven: parsedJson.revenue_model.break_even
              ? String(parsedJson.revenue_model.break_even)
              : undefined,
          };
        }
        if (parsedJson.operations_plan) {
          operationsPlan = {
            manufacturing: Array.isArray(parsedJson.operations_plan.manufacturing)
              ? parsedJson.operations_plan.manufacturing.map((item) => String(item))
              : [],
            qa: Array.isArray(parsedJson.operations_plan.qa)
              ? parsedJson.operations_plan.qa.map((item) => String(item))
              : [],
            logistics: Array.isArray(parsedJson.operations_plan.logistics)
              ? parsedJson.operations_plan.logistics.map((item) => String(item))
              : [],
            support: Array.isArray(parsedJson.operations_plan.support)
              ? parsedJson.operations_plan.support.map((item) => String(item))
              : [],
          };
        }
        if (Array.isArray(parsedJson.assumption_map)) {
          assumptionMap = parsedJson.assumption_map
            .filter((item) => item && item.assumption)
            .map((item) => ({
              assumption: String(item.assumption ?? ""),
              impact: (item.impact ?? "medium") as "low" | "medium" | "high",
              confidence:
                typeof item.confidence === "number"
                  ? Math.max(0, Math.min(100, item.confidence))
                  : 0,
              evidenceIds: Array.isArray(item.evidence_ids)
                ? item.evidence_ids.map((entry) => String(entry))
                : [],
              mitigation: item.mitigation ? String(item.mitigation) : undefined,
            }));
        }
        if (parsedJson.ip_strategy) {
          ipStrategy = {
            summary: String(parsedJson.ip_strategy.summary ?? ""),
            claimThemes: Array.isArray(parsedJson.ip_strategy.claim_themes)
              ? parsedJson.ip_strategy.claim_themes.map((item) => String(item))
              : [],
            filingPlan: Array.isArray(parsedJson.ip_strategy.filing_plan)
              ? parsedJson.ip_strategy.filing_plan.map((item) => String(item))
              : [],
            risks: Array.isArray(parsedJson.ip_strategy.risks)
              ? parsedJson.ip_strategy.risks.map((item) => String(item))
              : [],
          };
        }
      } catch {
        steps = [];
      }
      if (steps.length === 0) {
        steps = [
          "Define success criteria and safety constraints.",
          "Confirm material availability and supplier lead times.",
          "Build a low-fidelity prototype for core mechanism validation.",
          "Run validation tests and parameter sweeps.",
          "Review compliance requirements and update risk assessment.",
          "Iterate design and prepare a pilot-scale prototype.",
        ];
      }
      if (timeline.length === 0) {
        const durations = [2, 3, 4, 5, 6, 8, 8, 10];
        timeline = steps.slice(0, 8).map((step, index) => ({
          label: step,
          durationWeeks: durations[index] ?? 4,
          critical: index < 3,
          deliverable: step,
          dependsOn: index > 0 ? [steps[index - 1]] : [],
        }));
      }
      const materialCount = simulation?.materials?.length ?? 0;
      const riskCount = report.payload.risks?.length ?? 0;
      const complexity = 1 + Math.min(4, (materialCount + riskCount) / 4);
      const base = Math.round(25000 * complexity);
      if (!budget || typeof budget.low !== "number") {
        budget = {
          currency: "USD",
          low: base,
          medium: base * 2,
          high: base * 4,
          notes: [
            "Order-of-magnitude estimate only.",
            "Refine after supplier quotes and pilot testing.",
          ],
        };
      } else {
        const lowValue =
          typeof budget.low === "number"
            ? budget.low
            : typeof budget.medium === "number"
              ? Math.round(budget.medium / 2)
              : typeof budget.high === "number"
                ? Math.round(budget.high / 4)
                : base;
        const mediumValue =
          typeof budget.medium === "number" ? budget.medium : Math.round(lowValue * 2);
        const highValue =
          typeof budget.high === "number" ? budget.high : Math.round(mediumValue * 2);
        budget = {
          ...budget,
          currency: budget.currency ?? "USD",
          low: lowValue,
          medium: mediumValue,
          high: highValue,
        };
      }
      if (compliance.length === 0) {
        compliance = [
          "Safety review and hazard analysis.",
          "Regulatory scan for applicable standards.",
          "IP and prior art review.",
          "Supply chain and material compliance checks.",
          "Environmental impact screening.",
          "Quality management and documentation plan.",
        ];
      }
      if (riskBurndown.length === 0) {
        const stages = timeline.length ? timeline : steps.map((step) => ({ label: step }));
        const start = Math.min(95, Math.max(60, 60 + riskCount * 6));
        const end = 20;
        const denom = stages.length > 1 ? stages.length - 1 : 1;
        riskBurndown = stages.slice(0, 8).map((stage, index) => ({
          stage: stage.label,
          riskRemaining: Math.max(
            10,
            Math.round(start - ((start - end) * index) / denom)
          ),
          note: `After ${stage.label.toLowerCase()}.`,
        }));
      }
      if (supplierScout.length === 0) {
        const lead = Math.min(12, 3 + materialCount);
        supplierScout = [
          {
            category: "Materials & components",
            leadTimeWeeks: lead,
            notes: "Shortlist local distributors and specialty suppliers.",
          },
          {
            category: "Manufacturing & fabrication",
            leadTimeWeeks: 6,
            notes: "CNC, additive manufacturing, or contract fabrication partners.",
          },
          {
            category: "Testing & validation labs",
            leadTimeWeeks: 4,
            notes: "Bench testing, safety validation, and performance verification.",
          },
          {
            category: "Compliance & certification",
            leadTimeWeeks: 8,
            notes: "Regulatory, safety, and documentation review partners.",
          },
        ];
      }
      const evidenceSnapshots = listEvidenceSnapshots(db, projectId);
      const latestEvidence = evidenceSnapshots[0];
      const evidenceScores = latestEvidence?.hits.map((hit) => hit.score ?? 0) ?? [];
      const evidenceAvgRaw =
        evidenceScores.length > 0
          ? evidenceScores.reduce((sum, value) => sum + value, 0) / evidenceScores.length
          : 0;
      const evidenceAvg = evidenceAvgRaw <= 1 ? evidenceAvgRaw * 100 : evidenceAvgRaw;
      const evidenceScore = Math.max(0, Math.min(100, Math.round(evidenceAvg)));
      const evidenceTier =
        evidenceScore >= 75 ? "high" : evidenceScore >= 50 ? "medium" : "low";
      const evidenceCredibility = {
        score: evidenceScore,
        tier: evidenceTier as "low" | "medium" | "high",
        rationale: `${latestEvidence?.hits.length ?? 0} sources, avg relevance ${Math.round(
          evidenceAvg
        )}/100.`,
      };

      const constraintText = (parsed.constraints ?? []).join(" ").toLowerCase();
      const hasConstraint = parsed.constraints && parsed.constraints.length > 0;
      const budgetHigh = typeof budget?.high === "number" ? budget.high : base * 4;
      const constraintGates: {
        gate: string;
        status: "pass" | "review" | "risk";
        note?: string;
      }[] = [];
      const pushGate = (
        gate: string,
        status: "pass" | "review" | "risk",
        note?: string
      ) => {
        constraintGates.push({ gate, status, note });
      };
      if (!hasConstraint) {
        pushGate("Constraints captured", "review", "No explicit constraints provided.");
      } else {
        if (/cost|budget|cheap|low cost|affordable|under \\$/.test(constraintText)) {
          const status = budgetHigh > 100000 ? "risk" : "review";
          pushGate("Cost & budget", status, "Confirm budget matches cost constraints.");
        }
        if (/size|dimension|compact|portable|lightweight|weight/.test(constraintText)) {
          pushGate("Size & weight", "review", "Validate form factor against constraints.");
        }
        if (/power|battery|energy|watt|kw|voltage/.test(constraintText)) {
          pushGate("Power availability", "review", "Confirm power budget and efficiency.");
        }
        if (/thermal|heat|temperature|cooling/.test(constraintText)) {
          pushGate("Thermal limits", "review", "Model thermal loads and cooling.");
        }
        if (/material|composite|alloy|polymer/.test(constraintText)) {
          pushGate("Materials availability", "review", "Confirm material sourcing.");
        }
        if (/medical|biotech|clinical|regulated|certification|compliance/.test(constraintText)) {
          pushGate("Regulatory constraints", "risk", "Regulatory pathway likely.");
        }
        if (/manufactur|scale|production|factory/.test(constraintText)) {
          pushGate("Manufacturability", "review", "Assess scale-up readiness.");
        }
      }
      if (constraintGates.length === 0) {
        pushGate("Core feasibility", "review", "Add explicit constraints to refine gates.");
      }

      const formatRange = (low: number, high: number) =>
        `${budget?.currency ?? "USD"} ${Math.round(low).toLocaleString()}-${Math.round(
          high
        ).toLocaleString()}`;

      if (!executiveBrief || !executiveBrief.verdictSummary) {
        const fundingAskLow = budget?.low ?? base;
        const fundingAskHigh = budget?.high ?? base * 4;
        const riskMap = (report.payload.risks ?? []).slice(0, 3).map((risk) => ({
          category: risk,
          severity: (/regulatory|safety|compliance|legal/i.test(risk)
            ? "high"
            : "medium") as "low" | "medium" | "high",
          note: "Mitigation plan required.",
        }));
        executiveBrief = {
          verdictSummary: report.payload.decision?.rationale ?? report.payload.summary,
          fundingAsk: {
            currency: budget?.currency ?? "USD",
            low: fundingAskLow,
            high: fundingAskHigh,
          },
          riskMap,
          slideDeck: [
            {
              title: "Problem & opportunity",
              bullets: [
                report.payload.summary,
                "Market demand validated through evidence sweep.",
              ],
            },
            {
              title: "Solution & differentiation",
              bullets: [
                simulation?.recommendedPath ?? "Primary feasibility path defined.",
                "Prototype plan ready for validation.",
              ],
            },
            {
              title: "Execution plan",
              bullets: steps.slice(0, 3),
            },
          ],
        };
      }
      if (!competitiveIntel) {
        const evidenceTitles = (latestEvidence?.hits ?? [])
          .map((hit) => hit.title)
          .filter(Boolean)
          .slice(0, 3);
        competitiveIntel = {
          players: evidenceTitles.length
            ? evidenceTitles
            : ["Category incumbents", "Adjacent solution providers", "Emerging startups"],
          differentiators: [
            simulation?.recommendedPath ?? "Novel engineering approach",
            "Integrated feasibility + prototyping workflow",
          ],
          priceBands: [
            `Prototype: ${formatRange(budget?.low ?? base, budget?.medium ?? base * 2)}`,
            `Pilot: ${formatRange(budget?.medium ?? base * 2, budget?.high ?? base * 4)}`,
          ],
        };
      }
      if (hiringPlan.length === 0) {
        hiringPlan = [
          {
            phase: "Discovery & validation",
            roles: ["Technical lead", "Research analyst"],
            headcount: 2,
          },
          {
            phase: "Prototype build",
            roles: ["Product engineer", "Design lead"],
            headcount: 3,
          },
          {
            phase: "Pilot & compliance",
            roles: ["QA engineer", "Operations lead"],
            headcount: 3,
          },
        ];
      }
      if (budgetBurn.length === 0) {
        const totalWeeks = timeline.reduce(
          (sum, item) => sum + (item.durationWeeks ?? 4),
          0
        );
        const months = Math.max(1, totalWeeks / 4);
        const monthly = Math.round((budget?.medium ?? base * 2) / months);
        budgetBurn = hiringPlan.map((item) => ({
          phase: item.phase,
          monthlyBurn: monthly,
          notes: "Assumes blended staff + tooling costs.",
        }));
      }
      if (!scenarioAnalysis) {
        const baseScore = report.payload.scorecard.overall;
        const bestScore = Math.min(95, baseScore + 15);
        const worstScore = Math.max(15, baseScore - 25);
        scenarioAnalysis = {
          bestCase: `Constraints hold and suppliers align; expected viability ${bestScore}/100.`,
          expectedCase: `Core feasibility achievable with standard iteration; viability ${baseScore}/100.`,
          worstCase: `Critical constraints block progress; viability ${worstScore}/100.`,
          sensitivities: [
            ...(report.payload.risks ?? []).slice(0, 3),
            ...(parsed.constraints ?? []).slice(0, 2),
          ].filter(Boolean),
        };
      }
      if (assumptionMap.length === 0) {
        const assumptions =
          report.payload.assumptions?.length ? report.payload.assumptions : parsed.assumptions ?? [];
        const evidenceHits = report.payload.evidence?.highlights ?? [];
        assumptionMap = buildAssumptionMapFallback(assumptions, evidenceHits);
      }
      if (!ipStrategy) {
        ipStrategy = {
          summary:
            "High-level IP strategy: validate novelty themes and protect core mechanism; not legal advice.",
          claimThemes: [
            parsed.title,
            simulation?.recommendedPath ?? "Core mechanism",
            "Manufacturing or control differentiation",
          ].filter(Boolean),
          filingPlan: [
            "Document novel technical contributions and experimental results.",
            "Conduct professional prior art review.",
            "Draft provisional filing aligned to core differentiators.",
          ],
          risks: [
            "Overlapping prior art in adjacent categories.",
            "Regulatory or export constraints affecting patent scope.",
          ],
        };
      }
      if (!goToMarket) {
        goToMarket = {
          positioning:
            simulation?.recommendedPath ??
            "Differentiated solution grounded in feasibility evidence and rapid prototyping.",
          targetSegments: parsed.targetUsers?.length
            ? parsed.targetUsers.slice(0, 5)
            : ["Early adopters", "Enterprise innovation teams", "Pilot partners"],
          channels: ["Direct outreach", "Strategic partners", "Industry events"],
          launchPlan: [
            "Define pilot cohort and success metrics.",
            "Deliver demo/prototype to lighthouse customers.",
            "Collect feedback, iterate, and prepare scaled rollout.",
          ],
          marketingAssets: [
            "Vision deck with feasibility highlights",
            "Prototype demo video",
            "Technical one-pager",
          ],
          salesMotion: [
            "Pilot-first engagement with executive sponsor",
            "Validation-driven upsell to broader deployment",
          ],
          partnerships: ["Suppliers", "Compliance advisors", "Channel allies"],
          successMetrics: [
            "Pilot conversion rate",
            "Time-to-validation",
            "Unit cost reduction vs baseline",
          ],
        };
      }
      if (!pricingStrategy) {
        pricingStrategy = {
          model: "Value-based pricing with pilot milestone gates",
          tiers: ["Pilot engagement", "Production deployment", "Support & optimization"],
          rationale: "Align pricing to verified outcomes and validation milestones.",
          targetMargins: ["Prototype margin 25-35%", "Production margin 45-60%"],
        };
      }
      if (!revenueModel) {
        revenueModel = {
          streams: ["Product sales", "Integration services", "Maintenance/support"],
          unitEconomics: [
            "Target contribution margin per unit",
            "Payback period based on pilot conversion",
          ],
          breakEven: "Break even after initial pilot conversion and first production batch.",
        };
      }
      if (!operationsPlan) {
        operationsPlan = {
          manufacturing: ["Prototype line", "Pilot batch production", "Scale partner onboarding"],
          qa: ["Validation protocols", "Supplier QA audits", "Field performance tracking"],
          logistics: ["Component lead-time tracking", "Fulfillment runbook", "Spare parts plan"],
          support: ["Customer onboarding playbook", "Incident response", "Feedback loop"],
        };
      }
      const updatedPayload = {
        ...report.payload,
        generatedAt: new Date().toISOString(),
        buildPlan: steps,
        buildTimeline: timeline,
        buildBudget: budget,
        complianceChecklist: compliance,
        riskBurndown,
        supplierScout,
        executiveBrief,
        competitiveIntel,
        hiringPlan,
        budgetBurn,
        scenarioAnalysis,
        assumptionMap,
        ipStrategy,
        goToMarket,
        pricingStrategy,
        revenueModel,
        operationsPlan,
        constraintGates,
        evidenceCredibility,
      };
      saveReport(db, projectId, jobId, updatedPayload);
      const existingExperiments = listExperiments(db, projectId, jobId);
      if (existingExperiments.length === 0) {
        const seeds = [
          ...(simulation?.validationPlan ?? []).map((item) => ({
            title: item,
            hypothesis: item,
            approach: "Run controlled validation and document outcomes.",
          })),
          ...(simulation?.actionPlan ?? []).map((item) => ({
            title: item,
            hypothesis: item,
            approach: "Execute and capture results in the ledger.",
          })),
        ];
        const uniqueSeeds = Array.from(
          new Map(seeds.map((item) => [item.title, item])).values()
        ).slice(0, 10);
        uniqueSeeds.forEach((seed) => {
          saveExperiment(db, {
            id: crypto.randomUUID(),
            projectId,
            jobId,
            title: seed.title,
            status: "planned",
            hypothesis: seed.hypothesis,
            approach: seed.approach,
          });
        });
      }
      return steps;
    }
  );

  ipcMain.handle(
    "cad:generate-blueprint",
    async (_event, payload: { projectId: string; jobId: string; label?: string }) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      return generateBlueprintMedia(projectId, jobId, payload?.label);
    }
  );

  const generateBlueprintMedia = async (
    projectId: string,
    jobId: string,
    label?: string
  ) => {
    const report =
      getReportByJob(db, jobId) ??
      getLatestReport(db, projectId);
    const parsed = getParsedIdea(db, projectId);
    const title = report?.payload.summary ?? parsed?.summary ?? "Blueprint";
    const dims = parseDimensions(projectId);
    const primitive = inferPrimitive(projectId);
    const simulation = report?.payload.simulation;
    const materialHints = simulation?.materials?.map(
      (item) => `${item.item} (${item.quantity})`
    );
    const spec = await generateBlueprintSpecWithAI(projectId, dims, primitive, {
      summary: report?.payload.summary ?? parsed?.summary,
      recommendedPath: simulation?.recommendedPath,
      materials: materialHints,
    });
    const fallbackSpec = buildBlueprintSpec({
      title,
      dimensions: dims,
      primitive,
      callouts: ["Top view", "Side view", "Front view"],
      notes: ["Verify tolerances before printing."],
    });
    const svg = buildBlueprintSvg({ ...(spec ?? fallbackSpec), title: listProjects(db).find((p) => p.id === projectId)?.name || (spec ?? fallbackSpec).title });
    const fileName = `blueprint-${fileToken(jobId, "job id")}-${Date.now()}.svg`;
    const filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
    fs.writeFileSync(filePath, svg, "utf8");
    return saveReportMedia(db, {
      projectId,
      jobId,
      kind: "image",
      label: label ?? "Blueprint (SVG)",
      mime: "image/svg+xml",
      filePath,
    });
  };

  const generateCadPreviewMedia = async (
    projectId: string,
    jobId: string,
    label?: string
  ) => {
    const dims = parseDimensions(projectId);
    const primitive = inferPrimitive(projectId);
    const exportDir = path.join(app.getPath("userData"), "exports");
    const fileName = `preview-${fileToken(jobId, "job id")}-${Date.now()}.png`;
    const filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
    const scadPath = writablePathInside(userDataDir(), exportDir, `preview-${fileToken(jobId, "job id")}.scad`);
    const aiScad = await generateScadWithAI(projectId, dims, primitive);
    const scadBody =
      aiScad ??
      (primitive === "cylinder"
        ? `cylinder(h=${dims.height}, r=${Math.max(10, Math.min(dims.width, dims.depth) / 2)});`
        : primitive === "sphere"
          ? `sphere(r=${Math.max(10, Math.min(dims.width, dims.height, dims.depth) / 2)});`
          : primitive === "plate"
            ? `cube([${dims.width}, ${dims.depth}, ${Math.max(6, Math.round(dims.height * 0.15))}]);`
            : `cube([${dims.width}, ${dims.depth}, ${dims.height}]);`);
    fs.writeFileSync(scadPath, scadBody, "utf8");

    const openScadInfo = getOpenScadInfo();
    if (!openScadInfo.available) {
      return null;
    }
    const render = runOpenScad(["-o", filePath, "--imgsize", "900,700", "--viewall", scadPath]);
    if (!render.ok) {
      return null;
    }
    return saveReportMedia(db, {
      projectId,
      jobId,
      kind: "image",
      label: label ?? "3D preview",
      mime: "image/png",
      filePath,
    });
  };

  const isBlueprintLabel = (label: string) =>
    /blueprint|orthographic|technical|diagram|schematic|wireframe|cad/i.test(label);

  const pickTrellisSource = (
    projectId: string,
    mediaId?: string
  ): ReportMediaRecord | null => {
    const media = listProjectMedia(db, projectId);
    if (mediaId) {
      const match = media.find((item) => item.id === mediaId);
      if (match) {
        return match;
      }
    }
    const candidates = media.filter(
      (item) => item.kind === "image" && !isBlueprintLabel(item.label)
    );
    if (candidates.length === 0) {
      return null;
    }
    const preferred =
      candidates.find((item) => /concept|render|hero|visual/i.test(item.label)) ??
      candidates[0];
    return preferred ?? null;
  };

  const generateTrellisMeshInternal = async (
    projectId: string,
    jobId: string,
    mediaId?: string,
    label?: string
  ) => {
    const config = loadConfig();
    if (!config.trellisBaseUrl) {
      throw new Error("Trellis base URL missing. Configure Trellis in settings.");
    }
    const source = pickTrellisSource(projectId, mediaId);
    if (!source) {
      throw new Error("Concept image not available for Trellis conversion.");
    }
    // SR-40: only an image really inside userData, read from the checked path.
    const sourcePath = realPathInside(app.getPath("userData"), source.filePath);
    if (!sourcePath) {
      throw new Error("Concept image file missing on disk, or outside the app's data folder.");
    }
    const imageBuffer = fs.readFileSync(sourcePath);
    const requestBody = {
      imageBase64: imageBuffer.toString("base64"),
      imageMime: source.mime,
      output: "obj",
      mode: config.trellisMode ?? "auto",
      model: config.trellisModel ?? "microsoft/TRELLIS.2-4B",
      prompt: getLatestReport(db, projectId)?.payload.summary,
      hfToken: config.trellisHfToken,
    };
    const trellisTimeoutMs =
      config.trellisMode === "cpu" ? 720000 : config.trellisMode === "gpu" ? 360000 : 480000;
    const response = await requestWithRetry(
      `${config.trellisBaseUrl}/convert`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.trellisApiKey ? { Authorization: `Bearer ${config.trellisApiKey}` } : {}),
        },
        body: JSON.stringify(requestBody),
      },
      {
        timeoutMs: trellisTimeoutMs,
        retries: 1,
      }
    );
    if (!response.ok) {
      const text = await readErrorBody(response, [config.trellisApiKey, config.trellisHfToken]);
      throw new Error(`Trellis error: ${response.status} ${text}`);
    }
    const data = await readJson<Record<string, unknown>>(response, "Trellis");
    const meshBase64 =
      (typeof data.meshBase64 === "string" && data.meshBase64) ||
      (typeof data.mesh === "string" && data.mesh) ||
      (typeof data.data === "string" && data.data) ||
      "";
    if (!meshBase64) {
      throw new Error("Trellis response missing mesh payload.");
    }
    const meshMime =
      (typeof data.meshMime === "string" && data.meshMime) ||
      (typeof data.mime === "string" && data.mime) ||
      "model/obj";
    const extension = meshMime.includes("stl")
      ? "stl"
      : meshMime.includes("gltf") || meshMime.includes("glb")
        ? "glb"
        : "obj";
    const exportDir = path.join(app.getPath("userData"), "exports", "trellis");
    const meshPath = writablePathInside(userDataDir(), exportDir, `trellis-${fileToken(jobId, "job id")}-${Date.now()}.${extension}`);
    fs.writeFileSync(meshPath, Buffer.from(meshBase64, "base64"));
    const meshRecord = saveReportMedia(db, {
      projectId,
      jobId,
      kind: "model",
      label: label ?? "Trellis 2 mesh",
      mime: meshMime,
      filePath: meshPath,
    });

    let previewId: string | undefined;
    const previewBase64 =
      (typeof data.previewBase64 === "string" && data.previewBase64) ||
      (typeof data.preview === "string" && data.preview) ||
      "";
    if (previewBase64) {
      const previewMime =
        (typeof data.previewMime === "string" && data.previewMime) || "image/png";
      const previewExt = previewMime.includes("jpeg") ? "jpg" : "png";
      const previewPath = writablePathInside(userDataDir(), mediaDir(), `trellis-${fileToken(jobId, "job id")}-${Date.now()}.${previewExt}`);
      fs.writeFileSync(previewPath, Buffer.from(previewBase64, "base64"));
      const media = saveReportMedia(db, {
        projectId,
        jobId,
        kind: "image",
        label: label ?? "Trellis 2 preview",
        mime: previewMime,
        filePath: previewPath,
      });
      previewId = media.id;
    }

    return { meshPath: meshRecord.filePath, previewId };
  };

  const generateSimulationInfographicMedia = async (
    projectId: string,
    jobId: string,
    label?: string
  ) => {
    const report =
      getReportByJob(db, jobId) ??
      getLatestReport(db, projectId);
    const simulation = report?.payload.simulation;
    if (!report || !simulation) {
      throw new Error("Simulation data unavailable for infographic.");
    }
    const svg = buildSimulationInfographicSvg({
      title: report.payload.summary ?? "Simulation",
      summary: simulation.summary ?? "Simulation summary",
      confidence: simulation.confidence ?? 0,
      recommendedPath: simulation.recommendedPath,
      findings: simulation.findings ?? [],
      actionPlan: simulation.actionPlan,
      parameterSweep: simulation.parameterSweep,
      attempts: simulation.attempts?.map((item) => ({
        label: item.label,
        viability: item.viability,
      })),
    });
    const fileName = `simulation-infographic-${fileToken(jobId, "job id")}-${Date.now()}.svg`;
    const filePath = writablePathInside(userDataDir(), mediaDir(), fileName);
    fs.writeFileSync(filePath, svg, "utf8");
    return saveReportMedia(db, {
      projectId,
      jobId,
      kind: "image",
      label: label ?? "Simulation infographic",
      mime: "image/svg+xml",
      filePath,
    });
  };

  /** Folder every CAD export is saved in (STL, glTF, blueprint SVG/PDF, animation). */
  const cadExportDir = () => path.join(app.getPath("userData"), "exports");

  /** What the exporters need from the job's report, falling back to the parsed idea. */
  const buildExportSource = (projectId: string, jobId: string): ExportSource => {
    const report = getReportByJob(db, jobId) ?? getLatestReport(db, projectId);
    const parsed = getParsedIdea(db, projectId);
    const payload = report?.payload;
    const cad = payload?.cad;
    const projectName = listProjects(db).find((p) => p.id === projectId)?.name;
    const generatedAt = typeof payload?.generatedAt === "string" ? payload.generatedAt : "";
    return {
      title: projectName || payload?.summary || parsed?.summary || "Prototype",
      primitive: cad?.primitive ?? inferPrimitive(projectId),
      dimensions: cad?.dimensions ?? parseDimensions(projectId),
      materials: payload?.simulation?.materials,
      engine: cad?.engineLabel || cad?.engine || undefined,
      prototypePlan: payload?.prototypePlan,
      actionPlan: payload?.simulation?.actionPlan,
      date: /^\d{4}-\d{2}-\d{2}/.test(generatedAt) ? generatedAt.slice(0, 10) : undefined,
    };
  };

  /** Builds, saves to userData/exports, and records each file as report media of the requested job. */
  const exportCadFiles = (kind: ExportKind, projectId: string, jobId: string) => {
    const source = buildExportSource(projectId, jobId);
    const files = buildExportFiles(kind, source, jobId);
    const saved = saveExportFiles(cadExportDir(), files);
    for (const file of files) {
      const filePath = saved[`${file.role}Path`];
      deleteReportMediaForFile(db, jobId, filePath);
      saveReportMedia(db, {
        projectId,
        jobId,
        kind: file.mediaKind,
        label: file.label,
        mime: file.mime,
        filePath,
      });
    }
    return saved;
  };

  const requireExportIds = (payload: { projectId?: unknown; jobId?: unknown } | undefined) => {
    const projectId = typeof payload?.projectId === "string" ? payload.projectId : "";
    const jobId = typeof payload?.jobId === "string" ? payload.jobId : "";
    if (!projectId || !jobId) {
      throw new Error("Project and job id are required.");
    }
    return { projectId, jobId };
  };

  /** Re-throw with the export named, so the report viewer can show what failed. */
  const runCadExport = <T>(label: string, run: () => T): T => {
    try {
      return run();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`${label} export failed`, error);
      throw new Error(`${label} export failed: ${reason}`);
    }
  };

  ipcMain.handle("cad:export-source", async (_event, payload: { projectId: string; jobId: string }) => {
    const { projectId, jobId } = requireExportIds(payload);
    return buildExportSource(projectId, jobId);
  });

  ipcMain.handle(
    "cad:export-gltf",
    async (_event, payload: { projectId: string; jobId: string }) => {
      const { projectId, jobId } = requireExportIds(payload);
      return runCadExport("glTF", () => exportCadFiles("gltf", projectId, jobId));
    }
  );

  ipcMain.handle(
    "cad:export-blueprint-svg",
    async (_event, payload: { projectId: string; jobId: string }) => {
      const { projectId, jobId } = requireExportIds(payload);
      return runCadExport("Blueprint SVG", () => exportCadFiles("blueprint-svg", projectId, jobId));
    }
  );

  ipcMain.handle(
    "cad:export-blueprint-pdf",
    async (_event, payload: { projectId: string; jobId: string }) => {
      const { projectId, jobId } = requireExportIds(payload);
      return runCadExport("Blueprint PDF", () => exportCadFiles("blueprint-pdf", projectId, jobId));
    }
  );

  ipcMain.handle(
    "cad:export-animation",
    async (_event, payload: { projectId: string; jobId: string }) => {
      const { projectId, jobId } = requireExportIds(payload);
      return runCadExport("Animation", () => exportCadFiles("animation", projectId, jobId));
    }
  );

  ipcMain.handle(
    "cad:export-stl",
    async (
      _event,
      payload: { projectId: string; jobId: string; forceOpenScad?: boolean }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      return exportPrototypeStlInternal(projectId, jobId, Boolean(payload?.forceOpenScad));
    }
  );

  const exportPrototypeStlInternal = async (
    projectId: string,
    jobId: string,
    forceOpenScad: boolean
  ) => {
    const dims = parseDimensions(projectId);
    const primitive = inferPrimitive(projectId);
    const exportDir = cadExportDir();
    const filePath = writablePathInside(userDataDir(), exportDir, `prototype-${fileToken(jobId, "job id")}.stl`);
    const scadPath = writablePathInside(userDataDir(), exportDir, `prototype-${fileToken(jobId, "job id")}.scad`);
    const aiScad = await generateScadWithAI(projectId, dims, primitive);
    const scadBody =
      aiScad ??
      (primitive === "cylinder"
        ? `cylinder(h=${dims.height}, r=${Math.max(10, Math.min(dims.width, dims.depth) / 2)});`
        : primitive === "sphere"
          ? `sphere(r=${Math.max(10, Math.min(dims.width, dims.height, dims.depth) / 2)});`
          : primitive === "plate"
            ? `cube([${dims.width}, ${dims.depth}, ${Math.max(6, Math.round(dims.height * 0.15))}]);`
            : `cube([${dims.width}, ${dims.depth}, ${dims.height}]);`);
    fs.writeFileSync(scadPath, scadBody, "utf8");

    const openScadInfo = getOpenScadInfo();
    if (!openScadInfo.available && forceOpenScad) {
      throw new Error("OpenSCAD not available. Install it or disable Force OpenSCAD.");
    }
    if (openScadInfo.available) {
      const render = runOpenScad(["-o", filePath, scadPath]);
      if (render.ok) {
        return { stlPath: filePath, scadPath, openScad: openScadInfo.version };
      }
      if (forceOpenScad) {
        throw new Error("OpenSCAD render failed. Check your OpenSCAD install.");
      }
    }

    const fallbackStl = buildPrimitiveStl(primitive, {
      width: dims.width,
      height: dims.height,
      depth: dims.depth,
    });
    fs.writeFileSync(filePath, fallbackStl, "utf8");
    return { stlPath: filePath, scadPath, openScad: openScadInfo.version ?? "" };
  };

  ipcMain.handle(
    "cad:generate-preview",
    async (_event, payload: { projectId: string; jobId: string; label?: string }) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      const preview = await generateCadPreviewMedia(projectId, jobId, payload?.label);
      if (!preview) {
        throw new Error("3D preview unavailable. Install OpenSCAD to enable preview renders.");
      }
      return preview;
    }
  );

  ipcMain.handle("cad:check-trellis", async () => {
    const config = loadConfig();
    if (!config.trellisBaseUrl) {
      throw new Error("Trellis base URL missing.");
    }
    const endpoints = ["/health", "/status"];
    let lastMessage = "";
    for (const endpoint of endpoints) {
      const response = await requestWithRetry(
        `${config.trellisBaseUrl}${endpoint}`,
        {
          method: "GET",
          headers: {
            ...(config.trellisApiKey ? { Authorization: `Bearer ${config.trellisApiKey}` } : {}),
          },
        },
        {
          timeoutMs: 8000,
          retries: 0,
        }
      );
      const body = await readErrorBody(response, [config.trellisApiKey, config.trellisHfToken]);
      if (response.ok) {
        let message = body || "Trellis online.";
        try {
          const parsed = JSON.parse(body) as {
            trellis_cmd?: boolean;
            trellis_python?: boolean;
            status?: string;
          };
          if (parsed && typeof parsed === "object") {
            if (parsed.trellis_cmd === false) {
              message = "Trellis adapter running (mock mode; set TRELLIS_CMD).";
            } else if (parsed.trellis_python === false) {
              message = "Trellis adapter running (Python module missing).";
            } else if (typeof parsed.status === "string") {
              message = parsed.status;
            }
          }
        } catch {
          // Keep text response.
        }
        return {
          ok: true,
          status: response.status,
          message,
        };
      }
      lastMessage = `Status ${response.status}: ${body}`;
    }
    return { ok: false, message: lastMessage || "Trellis unavailable." };
  });

  ipcMain.handle("cad:check-trellis-auth", async () => {
    const config = loadConfig();
    if (!config.trellisBaseUrl) {
      throw new Error("Trellis base URL missing.");
    }
    if (!config.trellisHfToken) {
      return { ok: false, message: "Hugging Face token missing." };
    }
    const response = await requestWithRetry(
      `${config.trellisBaseUrl}/auth-check`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.trellisApiKey ? { Authorization: `Bearer ${config.trellisApiKey}` } : {}),
        },
        body: JSON.stringify({ hfToken: config.trellisHfToken }),
      },
      {
        timeoutMs: 12000,
        retries: 0,
      }
    );
    const body = await readErrorBody(response, [config.trellisApiKey, config.trellisHfToken]);
    if (response.ok) {
      let message = "Token accepted.";
      let details = "";
      try {
        const parsed = JSON.parse(body) as { message?: string; details?: string };
        if (parsed.message) {
          message = parsed.message;
        }
        if (parsed.details) {
          details = parsed.details;
        }
      } catch {
        // keep plain text
      }
      return { ok: true, status: response.status, message, details };
    }
    return {
      ok: false,
      status: response.status,
      message: body || "Token validation failed.",
    };
  });

  ipcMain.handle(
    "cad:generate-trellis",
    async (
      _event,
      payload: { projectId: string; jobId: string; mediaId?: string; label?: string }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      return generateTrellisMeshInternal(
        projectId,
        jobId,
        payload?.mediaId,
        payload?.label
      );
    }
  );

  ipcMain.handle("analysis:export-pdf", async (_event, jobId: string) => {
    if (!jobId) {
      throw new Error("Job id is required");
    }
    const pdfBuffer = await buildJobPdfBuffer(jobId);
    // Save where people look for documents, under a readable name. Fall back
    // to the app's own folder if Documents cannot be written.
    const exportReport = getReportByJob(db, jobId);
    const title =
      (exportReport && listProjects(db).find((item) => item.id === exportReport.projectId)?.name) || "";
    const safeTitle =
      title
        .replace(/[^\p{L}\p{N} _-]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60) || "Idea";
    const fileName = `${safeTitle} - feasibility report ${new Date().toISOString().slice(0, 10)}.pdf`;
    const candidates = [
      path.join(app.getPath("documents"), "Forge"),
      path.join(app.getPath("userData"), "exports"),
    ];
    let lastError: unknown;
    for (const exportDir of candidates) {
      try {
        const filePath = writablePathInside(exportDir, exportDir, fileName);
        fs.writeFileSync(filePath, pdfBuffer);
        return filePath;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("The PDF could not be saved.");
  });

  // Reveal an exported file in the system file manager. Limited to the two
  // folders this app writes exports to.
  ipcMain.handle("shell:show-export", (_event, filePath: string) => {
    if (typeof filePath !== "string" || !filePath) return false;
    // SR-19: compare real paths, so a link inside an export folder that points
    // elsewhere is judged by where it points.
    const real = (target: string) => {
      try {
        return fs.realpathSync(target);
      } catch {
        return null;
      }
    };
    const resolved = real(path.resolve(filePath));
    if (!resolved) return false;
    const roots = [
      path.join(app.getPath("documents"), "Forge"),
      path.join(app.getPath("userData"), "exports"),
    ]
      .map(real)
      .filter((root): root is string => Boolean(root));
    const inside = roots.some((root) => {
      const relative = path.relative(root, resolved);
      return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
    });
    if (!inside) return false;
    shell.showItemInFolder(resolved);
    return true;
  });

  ipcMain.handle("report:export-exec-pdf", async (_event, jobId: string) => {
    if (!jobId) {
      throw new Error("Job id is required");
    }
    const exportDir = path.join(app.getPath("userData"), "exports", "executive");
    const filePath = writablePathInside(userDataDir(), exportDir, `executive-${fileToken(jobId, "job id")}.pdf`);
    const pdfBuffer = await buildExecutivePdfBuffer(jobId);
    fs.writeFileSync(filePath, pdfBuffer);
    return filePath;
  });

  ipcMain.handle("report:export-exec-reel", async (_event, jobId: string) => {
    if (!jobId) {
      throw new Error("Job id is required");
    }
    const report = getReportByJob(db, jobId);
    if (!report) {
      throw new Error("Report not found");
    }
    const exportDir = path.join(app.getPath("userData"), "exports", "executive-reel");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const baseName = `exec-reel-${fileToken(report.projectId, "project id")}-${fileToken(jobId, "job id").slice(0, 6)}-${timestamp}`;
    const zipPath = writablePathInside(userDataDir(), exportDir, `${baseName}.zip`);
    const zipWriter = createZipWriter();
    const pdfBuffer = await buildExecutivePdfBuffer(jobId);
    zipWriter.addFile("executive-brief.pdf", pdfBuffer);
    const media = listReportMedia(db, jobId);
    const found = media.find((item) => /infographic/i.test(item.label));
    // SR-39, SR-40: only an infographic really inside userData (null if
    // missing too), read from the checked real path.
    const infographicPath = found ? realPathInside(userDataDir(), found.filePath) : null;
    const infographic = infographicPath ? found : undefined;
    if (infographic && infographicPath) {
      const ext = path.extname(infographic.filePath) || ".png";
      const data = fs.readFileSync(infographicPath);
      zipWriter.addFile(`assets/simulation-infographic${ext}`, data);
    }
    const manifest = JSON.stringify(
      {
        projectId: report.projectId,
        jobId,
        generatedAt: new Date().toISOString(),
        includes: {
          executivePdf: true,
          simulationInfographic: Boolean(infographic),
        },
      },
      null,
      2
    );
    zipWriter.addFile("manifest.json", Buffer.from(manifest, "utf8"));
    fs.writeFileSync(zipPath, zipWriter.toBuffer());
    return zipPath;
  });

  ipcMain.handle(
    "roadmap:generate-sop",
    async (
      _event,
      payload: { projectId: string; jobId: string; label: string; summary?: string; deliverable?: string }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      const label = payload?.label ?? "";
      if (!projectId || !jobId || !label) {
        throw new Error("Project, job id, and label are required.");
      }
      const report = getReportByJob(db, jobId) ?? getLatestReport(db, projectId);
      const parsed = getParsedIdea(db, projectId);
      if (!report || !parsed) {
        throw new Error("Report or parsed idea missing.");
      }
      const config = loadConfig();
      const llm = resolveLlm(config, { model: config.simulationModel });
      if (!llm || config.useMockAgents) {
        throw new Error("This tool needs a connected AI. Connect one in Settings, then try again.");
      }
        await prepareClaudeSignin(config);
      const client = createLLMClient({
        provider: llm.provider,
        apiKey: llm.apiKey,
        model: llm.model,
        baseUrl: llm.baseUrl,
      });
      const simulation = report.payload.simulation;
      const materialText = simulation?.materials?.map(
        (item) => `${item.item} (${item.quantity})`
      );
      const prompt = `You are generating a practical SOP for a business team to deliver a product milestone. Return JSON only:
{
  "steps": string[],
  "deliverables": string[],
  "tools": string[],
  "market_actions": string[],
  "qa_checks": string[]
}
Keep it actionable but safe: no dangerous instructions, no chemical/medical procedures, no weapons, no formulas. Focus on planning, procurement, validation, documentation, and go-to-market preparation.
Include business actions that help sell the product (pricing, channels, messaging, pilots, sales).

Idea: ${parsed.title}
Summary: ${report.payload.summary}
Milestone: ${label}
Milestone summary: ${payload.summary ?? ""}
Deliverable: ${payload.deliverable ?? ""}
Constraints: ${(parsed.constraints ?? []).join(", ") || "none"}
Materials: ${materialText?.join(", ") || "TBD"}
Recommended path: ${simulation?.recommendedPath ?? "N/A"}`;
      const response = await client.chat([
        { role: "system", content: "Return JSON only." },
        { role: "user", content: prompt },
      ]);
      let sopResult = {
        steps: [
          "Define success criteria and acceptance tests.",
          "Assign owners, budget, and timeline.",
          "Procure required materials and tooling.",
          "Validate outputs and document results.",
          "Prepare a customer-facing summary for stakeholders.",
        ],
        deliverables: ["Milestone report", "Decision memo"],
        tools: ["Issue tracker", "Shared documentation", "Prototype build log"],
        marketActions: ["Clarify ICP and value proposition", "Draft launch messaging"],
        qaChecks: ["Risk review", "Compliance checklist update"],
      };
      try {
        const parsedJson = JSON.parse(response) as {
          steps?: string[];
          deliverables?: string[];
          tools?: string[];
          market_actions?: string[];
          qa_checks?: string[];
        };
        sopResult = {
          steps: Array.isArray(parsedJson.steps) ? parsedJson.steps.map(String) : [],
          deliverables: Array.isArray(parsedJson.deliverables)
            ? parsedJson.deliverables.map(String)
            : [],
          tools: Array.isArray(parsedJson.tools) ? parsedJson.tools.map(String) : [],
          marketActions: Array.isArray(parsedJson.market_actions)
            ? parsedJson.market_actions.map(String)
            : [],
          qaChecks: Array.isArray(parsedJson.qa_checks) ? parsedJson.qa_checks.map(String) : [],
        };
      } catch {
        // fall back to defaults above
      }
      const updatedPayload = {
        ...report.payload,
        generatedAt: new Date().toISOString(),
        roadmapSops: {
          ...(report.payload.roadmapSops ?? {}),
          [label]: sopResult,
        },
      };
      saveReport(db, projectId, jobId, updatedPayload);
      return sopResult;
    }
  );

  ipcMain.handle(
    "report:generate-assumption-map",
    async (_event, payload: { projectId: string; jobId: string }) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      if (!projectId || !jobId) {
        throw new Error("Project id and job id are required.");
      }
      const report = getReportByJob(db, jobId) ?? getLatestReport(db, projectId);
      const parsed = getParsedIdea(db, projectId);
      if (!report || !parsed) {
        throw new Error("Report or parsed idea missing.");
      }
      const assumptions =
        report.payload.assumptions?.length ? report.payload.assumptions : parsed.assumptions ?? [];
      const evidenceHits = report.payload.evidence?.highlights ?? [];
      let assumptionMap: AssumptionMapEntry[] = buildAssumptionMapFallback(
        assumptions,
        evidenceHits
      );
      const config = loadConfig();
      const llm = resolveLlm(config);
      if (llm && !config.useMockAgents) {
        try {
          const client = createLLMClient({
            provider: llm.provider,
            apiKey: llm.apiKey,
            model: llm.model,
            baseUrl: llm.baseUrl,
          });
          const evidenceList = evidenceHits
            .slice(0, 8)
            .map((hit) => `${hit.id}: ${hit.title}`)
            .join("\n");
          const prompt = `Return JSON only: [{"assumption": string, "impact": "low|medium|high", "confidence": number, "evidence_ids": string[], "mitigation": string}]
Assumptions:
${assumptions.slice(0, 6).join("\n")}
Evidence (id: title):
${evidenceList || "No evidence"}\n`;
          const response = await client.chat([
            { role: "system", content: "Return JSON only." },
            { role: "user", content: prompt },
          ]);
          const parsedJson = JSON.parse(response) as {
            assumption?: string;
            impact?: "low" | "medium" | "high";
            confidence?: number;
            evidence_ids?: string[];
            mitigation?: string;
          }[];
          if (Array.isArray(parsedJson) && parsedJson.length) {
            assumptionMap = parsedJson
              .filter((item) => item && item.assumption)
              .map((item) => ({
                assumption: String(item.assumption ?? ""),
                impact: (item.impact ?? "medium") as "low" | "medium" | "high",
                confidence:
                  typeof item.confidence === "number"
                    ? Math.max(0, Math.min(100, item.confidence))
                    : 0,
                evidenceIds: Array.isArray(item.evidence_ids)
                  ? item.evidence_ids.map((entry) => String(entry))
                  : [],
                mitigation: item.mitigation ? String(item.mitigation) : undefined,
              }));
          }
        } catch {
          // fall back to heuristic map
        }
      }
      const updatedPayload = {
        ...report.payload,
        generatedAt: new Date().toISOString(),
        assumptionMap,
      };
      saveReport(db, projectId, jobId, updatedPayload);
      return assumptionMap;
    }
  );

  ipcMain.handle(
    "experiments:list",
    async (_event, payload: { projectId: string; jobId?: string }) => {
      const projectId = payload?.projectId ?? "";
      if (!projectId) {
        throw new Error("Project id is required.");
      }
      return listExperiments(db, projectId, payload?.jobId);
    }
  );

  ipcMain.handle(
    "experiments:save",
    async (
      _event,
      payload: {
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
      }
    ) => {
      if (!payload?.projectId || !payload?.jobId || !payload?.id) {
        throw new Error("Project id, job id, and experiment id are required.");
      }
      const isOptionalText = (value: unknown) => value === undefined || typeof value === "string";
      if (
        typeof payload.projectId !== "string" ||
        typeof payload.jobId !== "string" ||
        typeof payload.id !== "string" ||
        typeof payload.title !== "string" ||
        !payload.title.trim() ||
        !EXPERIMENT_STATUSES.includes(payload.status) ||
        !(payload.costEstimate === undefined || (typeof payload.costEstimate === "number" && Number.isFinite(payload.costEstimate))) ||
        !["hypothesis", "approach", "successCriteria", "outcome", "impact", "notes"].every((field) =>
          isOptionalText((payload as Record<string, unknown>)[field])
        )
      ) {
        throw new Error(
          "An experiment needs a title, a status of planned, running, passed or failed, text for its notes, and a number for its cost."
        );
      }
      return saveExperiment(db, {
        id: payload.id,
        projectId: payload.projectId,
        jobId: payload.jobId,
        title: payload.title,
        status: payload.status,
        hypothesis: payload.hypothesis,
        approach: payload.approach,
        successCriteria: payload.successCriteria,
        costEstimate: payload.costEstimate,
        outcome: payload.outcome,
        impact: payload.impact,
        notes: payload.notes,
      });
    }
  );

  ipcMain.handle(
    "decisions:list",
    async (_event, payload: { projectId: string; jobId?: string }) => {
      const projectId = payload?.projectId ?? "";
      if (!projectId) {
        throw new Error("Project id is required.");
      }
      return listDecisionLog(db, projectId, payload?.jobId);
    }
  );

  ipcMain.handle(
    "decisions:add",
    async (
      _event,
      payload: {
        projectId: string;
        jobId: string;
        decision: string;
        owner?: string;
        status?: "approved" | "hold" | "rejected" | "needs-review";
        rationale?: string;
      }
    ) => {
      if (!payload?.projectId || !payload?.jobId || !payload?.decision) {
        throw new Error("Project id, job id, and decision are required.");
      }
      const isOptionalText = (value: unknown) => value === undefined || typeof value === "string";
      if (
        typeof payload.projectId !== "string" ||
        typeof payload.jobId !== "string" ||
        typeof payload.decision !== "string" ||
        !isOptionalText(payload.owner) ||
        !isOptionalText(payload.rationale) ||
        !(payload.status === undefined || DECISION_STATUSES.includes(payload.status))
      ) {
        throw new Error(
          "A decision needs text for the decision, owner and rationale, and a status of approved, hold, rejected or needs-review."
        );
      }
      return addDecisionLogEntry(db, {
        projectId: payload.projectId,
        jobId: payload.jobId,
        decision: payload.decision,
        owner: payload.owner,
        status: payload.status,
        rationale: payload.rationale,
      });
    }
  );

  ipcMain.handle("report:export-pitch-pack", async (_event, jobId: string) => {
    if (!jobId) {
      throw new Error("Job id is required");
    }
    const exportDir = path.join(app.getPath("userData"), "exports", "pitch-pack");
    const filePath = writablePathInside(userDataDir(), exportDir, `pitch-pack-${fileToken(jobId, "job id")}.pdf`);
    const pdfBuffer = await buildPitchPackPdfBuffer(jobId);
    fs.writeFileSync(filePath, pdfBuffer);
    return filePath;
  });

  ipcMain.handle(
    "report:export-compliance-pack",
    async (_event, payload: { projectId: string; jobId: string }) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      if (!projectId || !jobId) {
        throw new Error("Project id and job id are required.");
      }
      // The pack joins this job's report with the project's decisions and
      // evidence: both must belong to the same project.
      requireProjectJob(projectId, jobId);
      return exportCompliancePackInternal(projectId, jobId);
    }
  );

  ipcMain.handle(
    "report:export-rfq-pack",
    async (
      _event,
      payload: { projectId: string; jobId: string; costOverrides?: Record<string, number> }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      if (!projectId || !jobId) {
        throw new Error("Project id and job id are required.");
      }
      requireProjectJob(projectId, jobId);
      return exportRfqPackInternal(projectId, jobId, payload.costOverrides);
    }
  );

  ipcMain.handle(
    "report:export-bundle",
    async (
      _event,
      payload: {
        projectId: string;
        jobId: string;
        format?: "zip" | "folder";
        destination?: string;
        includePdf?: boolean;
      }
    ) => {
      const projectId = payload?.projectId ?? "";
      const jobId = payload?.jobId ?? "";
      requireProjectJob(projectId, jobId);
      if (
        payload.destination !== undefined &&
        (typeof payload.destination !== "string" || !pickedExportDestinations.has(path.resolve(payload.destination)))
      ) {
        throw new Error("Choose the export destination in the save dialog first.");
      }
      return exportReportBundleInternal(db, {
        projectId,
        jobId,
        format: payload.format,
        destination: payload.destination,
        includePdf: payload.includePdf,
      });
    }
  );

  ipcMain.handle(
    "analysis:start",
    async (
      _event,
      payload: string | { projectId: string; forceReparse?: boolean }
    ) => {
      const projectId: unknown =
        typeof payload === "string" ? payload : payload?.projectId ?? "";
      const forceReparse = Boolean(
        typeof payload === "object" && payload?.forceReparse
      );
      if (typeof projectId !== "string" || !projectId) {
        throw new Error("Project id is required, as text.");
      }

      const settings = getProjectSettings(db, projectId);
      if (!settings.disclaimerAcceptedAt) {
        throw new Error("Disclaimers must be accepted before analysis.");
      }

      const currentConfig = loadConfig();
      await prepareClaudeSignin(currentConfig);
      setResearchBrowserHeaded(currentConfig.researchBrowserVisible !== false);
      if (!currentConfig.useMockAgents && !resolveLlm(currentConfig)) {
        throw new Error(
          "No AI is connected. Connect one in Settings, or switch to demo mode to see sample results."
        );
      }
      const autoExport = Boolean(currentConfig.autoExportOnComplete);
      const job = createJob(db, projectId, runAnalysisPipeline.stages);
      const controller = new AbortController();
      activeJobs.set(job.id, { cancelled: false, controller });
      const emitStatus = (payload: AnalysisStatusPayload) => {
        emitAnalysisStatus(payload);
      };

      void runAnalysisPipeline
        .execute({
          jobId: job.id,
          projectId,
          forceReparse,
          emitStatus,
          appendJobLog: (entry: JobLogEntry) => appendJobLog(db, job.id, entry),
          updateJobStage: (stageId: string, status: string) =>
            updateJobStage(db, job.id, stageId, status),
          completeJob: (status: string) => completeJob(db, job.id, status),
          recordRun: (status: string) => recordRun(db, projectId, status),
          loadDraft: () => getDraft(db, projectId),
          loadParsedIdea: () => {
            const parsed = getParsedIdea(db, projectId);
            if (!parsed) {
              return null;
            }
            const {
              title,
              summary,
              constraints,
              assumptions,
              targetUsers,
              environment,
              risks,
            } = parsed;
            return {
              title,
              summary,
              constraints,
              assumptions,
              targetUsers,
              environment,
              risks,
            };
          },
          persistParsedIdea: (input: ParsedIdeaInput) => {
            saveParsedIdea(db, projectId, input);
            return input;
          },
          saveEvidence: (payload: unknown) => {
            saveEvidence(db, projectId, payload);
          },
          saveReport: (payload) => {
            saveReport(db, projectId, job.id, payload);
          },
          exportReportBundle: autoExport
            ? async (jobIdToExport: string) => {
                const isHeadless =
                  process.env.FORGE_HEADLESS === "1" ||
                  app.commandLine.hasSwitch("headless");
                const includePdf = currentConfig.autoExportSkipPdfWhenHeadless
                  ? !isHeadless
                  : true;
                const result = await exportReportBundleInternal(db, {
                  projectId,
                  jobId: jobIdToExport,
                  format: currentConfig.autoExportFormat ?? "zip",
                  includePdf,
                });
                return result.bundlePath;
              }
            : undefined,
          getPatentCache: (query: string) => getPatentCache(db, query),
          savePatentCache: (query: string, hits: EvidenceHit[]) =>
            savePatentCache(db, query, hits),
          listSimulationAttempts: () => listSimulationAttempts(db, projectId),
          saveSimulationAttempts: (attempts) =>
            saveSimulationAttempts(db, projectId, attempts),
          generateReportImage: currentConfig.useMockAgents || forceReparse
            ? undefined
            : async (prompt?: string, label?: string) => {
                await generateReportImageInternal(db, {
                  projectId,
                  jobId: job.id,
                  prompt,
                  label,
                }, { signal: controller.signal });
              },
          isCancelled: () => activeJobs.get(job.id)?.cancelled ?? false,
          abortSignal: controller.signal,
        })
        .finally(() => {
          activeJobs.delete(job.id);
        });

      return job;
    }
  );

  ipcMain.handle("simulation:run", async (_event, payload: { projectId: string }) => {
    const projectId = payload?.projectId ?? "";
    if (!projectId) {
      throw new Error("Project id is required");
    }
    const settings = getProjectSettings(db, projectId);
    if (!settings.disclaimerAcceptedAt) {
      throw new Error("Disclaimers must be accepted before simulation.");
    }
    const parsed = loadParsedIdeaInput(projectId);
    if (!parsed) {
      throw new Error("Parsed idea missing. Run the idea wizard first.");
    }

    const currentConfig = loadConfig();
    await prepareClaudeSignin(currentConfig);
    const externalProvider = resolveExternalProvider(currentConfig);
    const job = createJob(db, projectId, ["simulation"]);
    const controller = new AbortController();
    activeJobs.set(job.id, { cancelled: false, controller });

    const emitStatus = (payload: AnalysisStatusPayload) => {
      emitAnalysisStatus(payload);
    };

    const startLog = createLog("simulation", "running", "Simulation started");
    appendJobLog(db, job.id, startLog);
    updateJobStage(db, job.id, "simulation", "running");
    emitStatus({
      jobId: job.id,
      projectId,
      jobStatus: "running",
      stages: { simulation: "running" },
      log: startLog,
    });

    const run = async () => {
      try {
        const priorAttempts = listSimulationAttempts(db, projectId);
        const result = await runSimulation(
          parsed,
          {
            llmProvider: currentConfig.llmProvider,
            meridianBaseUrl: currentConfig.meridianBaseUrl,
            meridianModel: currentConfig.meridianModel,
            anthropicApiKey: currentConfig.anthropicApiKey,
            anthropicModel: currentConfig.anthropicModel,
            openaiApiKey: currentConfig.openaiApiKey,
            openaiModel: currentConfig.openaiModel,
            codexModel: currentConfig.codexModel,
            omnirouteBaseUrl: currentConfig.omnirouteBaseUrl,
            omnirouteModel: currentConfig.omnirouteModel,
            useMockAgents: currentConfig.useMockAgents,
            simulationEngine: currentConfig.simulationEngine,
            simulationBaseUrl: externalProvider?.baseUrl ?? currentConfig.simulationBaseUrl,
            simulationApiKey: simulationKeyFor(currentConfig, externalProvider),
            simulationModel: currentConfig.simulationModel,
            simulationSearchMode: currentConfig.simulationSearchMode,
            simulationTimeBudgetMinutes: currentConfig.simulationTimeBudgetMinutes,
            simulationViabilityThreshold: currentConfig.simulationViabilityThreshold,
            simulationTimeoutMs: currentConfig.simulationTimeoutMs,
            simulationProfile: currentConfig.simulationProfile,
            simulationGuaranteeMode: currentConfig.simulationGuaranteeMode,
            simulationAllowFallbackModel: currentConfig.simulationAllowFallbackModel,
            simulationParameterFocus: currentConfig.simulationParameterFocus,
            simulationParameterRanges: currentConfig.simulationParameterRanges,
          },
          {
            signal: controller.signal,
            onAttempt: (message: string) => {
              const log = createLog("simulation", "running", message);
              const jobUpdate = appendJobLog(db, job.id, log);
              emitStatus({
                jobId: jobUpdate.id,
                projectId,
                jobStatus: jobUpdate.status,
                stages: jobUpdate.stages,
                log,
              });
            },
            attempts: 3,
            previousAttempts: priorAttempts,
          }
        );

        let cadSummaryResult: Awaited<ReturnType<typeof buildCadSummary>> | null = null;
        try {
          cadSummaryResult = await buildCadSummary(parsed, { signal: controller.signal });
        } catch {
          cadSummaryResult = null;
        }
        // A cancel during the CAD summary is a cancel, not a missing summary:
        // nothing is saved over the report and the run ends cancelled.
        controller.signal.throwIfAborted();

        // Kept only once the run is not cancelled: the next run treats saved
        // attempts as already tried and steers away from them.
        if (result.simulation.attempts?.length) {
          saveSimulationAttempts(db, projectId, result.simulation.attempts);
        }
        const latestReport = getLatestReport(db, projectId);
        const now = new Date().toISOString();
        const reportPayload = latestReport
          ? {
              ...latestReport.payload,
              generatedAt: now,
              simulation: result.simulation,
              cad: cadSummaryResult?.cadSummary ?? latestReport.payload.cad,
            }
          : {
              reportVersion: 1 as const,
              generatedAt: now,
              summary: parsed.summary || parsed.title,
              scorecard: {
                overall: 0,
                technicalPlausibility: 0,
                noveltyRisk: 0,
                complexity: 0,
                costRealism: 0,
                assumptionImpact: 0,
                rationale: {
                  note: "Simulation-only run. Full scoring not generated.",
                },
              },
              assumptions: parsed.assumptions ?? [],
              risks: parsed.risks ?? [],
              evidence: {
                count: 0,
                highlights: [],
              },
              prototypePlan: [],
              simulation: result.simulation,
              cad: cadSummaryResult?.cadSummary,
            };

        saveReport(db, projectId, job.id, reportPayload);

        const ensureSimulationArtifacts = async () => {
          const mediaItems = listReportMedia(db, job.id);
          const hasBlueprint = mediaItems.some((item) => /blueprint/i.test(item.label));
          const hasPreview = mediaItems.some((item) => /3d preview/i.test(item.label));
          const hasInfographic = mediaItems.some((item) =>
            /simulation infographic/i.test(item.label)
          );

          if (!hasBlueprint) {
            try {
              await generateBlueprintMedia(projectId, job.id, "Simulation blueprint");
              const log = createLog("simulation", "completed", "Blueprint generated.");
              const jobUpdate = appendJobLog(db, job.id, log);
              emitStatus({
                jobId: jobUpdate.id,
                projectId,
                jobStatus: jobUpdate.status,
                stages: jobUpdate.stages,
                log,
              });
            } catch (error) {
              const message =
                error instanceof Error ? error.message : "Blueprint generation failed.";
              const log = createLog("simulation", "completed", message);
              const jobUpdate = appendJobLog(db, job.id, log);
              emitStatus({
                jobId: jobUpdate.id,
                projectId,
                jobStatus: jobUpdate.status,
                stages: jobUpdate.stages,
                log,
              });
            }
          }

          if (!hasPreview) {
            try {
              const preview = await generateCadPreviewMedia(
                projectId,
                job.id,
                "3D preview"
              );
              if (preview) {
                const log = createLog("simulation", "completed", "3D preview generated.");
                const jobUpdate = appendJobLog(db, job.id, log);
                emitStatus({
                  jobId: jobUpdate.id,
                  projectId,
                  jobStatus: jobUpdate.status,
                  stages: jobUpdate.stages,
                  log,
                });
              }
            } catch (error) {
              const message =
                error instanceof Error ? error.message : "3D preview generation failed.";
              const log = createLog("simulation", "completed", message);
              const jobUpdate = appendJobLog(db, job.id, log);
              emitStatus({
                jobId: jobUpdate.id,
                projectId,
                jobStatus: jobUpdate.status,
                stages: jobUpdate.stages,
                log,
              });
            }
          }

          if (!hasInfographic) {
            try {
              await generateSimulationInfographicMedia(
                projectId,
                job.id,
                "Simulation infographic"
              );
              const log = createLog("simulation", "completed", "Simulation infographic generated.");
              const jobUpdate = appendJobLog(db, job.id, log);
              emitStatus({
                jobId: jobUpdate.id,
                projectId,
                jobStatus: jobUpdate.status,
                stages: jobUpdate.stages,
                log,
              });
            } catch (error) {
              const message =
                error instanceof Error ? error.message : "Infographic generation failed.";
              const log = createLog("simulation", "completed", message);
              const jobUpdate = appendJobLog(db, job.id, log);
              emitStatus({
                jobId: jobUpdate.id,
                projectId,
                jobStatus: jobUpdate.status,
                stages: jobUpdate.stages,
                log,
              });
            }
          }

          try {
            await exportPrototypeStlInternal(projectId, job.id, false);
            const log = createLog("simulation", "completed", "Prototype STL exported.");
            const jobUpdate = appendJobLog(db, job.id, log);
            emitStatus({
              jobId: jobUpdate.id,
              projectId,
              jobStatus: jobUpdate.status,
              stages: jobUpdate.stages,
              log,
            });
          } catch {
            // STL export is optional; ignore failures to keep simulation results.
          }
        };

        updateJobStage(db, job.id, "simulation", "completed");
        const doneLog = createLog(
          "simulation",
          "completed",
          result.message || "Simulation completed."
        );
        const doneJob = appendJobLog(db, job.id, doneLog);
        const completedJob = completeJob(db, job.id, "completed");
        recordRun(db, projectId, "completed");
        emitStatus({
          jobId: completedJob.id,
          projectId,
          jobStatus: completedJob.status,
          stages: doneJob.stages,
          log: doneLog,
        });

        // The run is over: the artifact steps after it belong to a completed
        // job, so a cancel now answers "not running" and logs nothing on it
        // (QA-067).
        activeJobs.delete(job.id);
        await ensureSimulationArtifacts();
      } catch (error) {
        if (controller.signal.aborted) {
          updateJobStage(db, job.id, "simulation", "cancelled");
          const cancelLog = createLog("simulation", "cancelled", "Simulation cancelled.");
          const cancelJob = appendJobLog(db, job.id, cancelLog);
          const cancelledJob = completeJob(db, job.id, "cancelled");
          recordRun(db, projectId, "cancelled");
          emitStatus({
            jobId: cancelledJob.id,
            projectId,
            jobStatus: cancelledJob.status,
            stages: cancelJob.stages,
            log: cancelLog,
          });
        } else {
          const message = error instanceof Error ? error.message : "Unknown error";
          updateJobStage(db, job.id, "simulation", "failed");
          const failLog = createLog(
            "simulation",
            "failed",
            `Simulation failed: ${message}`
          );
          const failJob = appendJobLog(db, job.id, failLog);
          const failedJob = completeJob(db, job.id, "failed");
          recordRun(db, projectId, "failed");
          emitStatus({
            jobId: failedJob.id,
            projectId,
            jobStatus: failedJob.status,
            stages: failJob.stages,
            log: failLog,
          });
        }
      } finally {
        activeJobs.delete(job.id);
      }
    };

    void run();
    return job;
  });
};
