import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

type DraftInput = {
  title: string;
  summary: string;
  description: string;
  constraints: string;
  assumptions: string;
  targetUsers: string;
  environment: string;
};

type ParsedIdeaInput = {
  title: string;
  summary: string;
  constraints: string[];
  assumptions: string[];
  targetUsers: string[];
  environment: string[];
  risks: string[];
};

// ipcRenderer.invoke wraps handler errors as
// "Error invoking remote method '<channel>': Error: <message>". Strip that wrapper
// so the renderer sees the handler's own message (e.g. one starting "LICENSE_REQUIRED:").
const invokeWithPlainError = async (channel: string, ...args: unknown[]) => {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      message.replace(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/, "")
    );
  }
};

// Passed by the main process as a launch argument, so the page knows which
// system it is on before any of it runs.
const platform =
  process.argv.find((argument) => argument.startsWith("--forge-platform="))?.slice("--forge-platform=".length) ?? "";

contextBridge.exposeInMainWorld("forge", {
  ping: () => "pong",
  /** "darwin", "win32" or "linux" in the desktop app; absent in the browser version. */
  platform,
  /** Tells the system which theme was chosen, so its frame, menus and dialogs match. */
  setNativeTheme: (theme: "system" | "light" | "dark") => ipcRenderer.invoke("shell:set-theme", theme),
  /** A menu item or shortcut asked for something: "new-idea", "settings" or "toggle-sidebar". */
  onShellCommand: (callback: (command: string) => void) => {
    const listener = (_event: IpcRendererEvent, command: string) => callback(command);
    ipcRenderer.on("shell:command", listener);
    return () => ipcRenderer.removeListener("shell:command", listener);
  },
  /** The window gained or lost focus. */
  onWindowFocus: (callback: (focused: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, focused: boolean) => callback(focused);
    ipcRenderer.on("shell:focus", listener);
    return () => ipcRenderer.removeListener("shell:focus", listener);
  },
  checkForUpdate: () => ipcRenderer.invoke("app:check-update"),
  testResearch: (query: string) => ipcRenderer.invoke("research:test", query),
  openResearchBrowser: () => ipcRenderer.invoke("research:open"),
  getResearchBrowser: () => ipcRenderer.invoke("research:browser"),
  probeLabs: () => ipcRenderer.invoke("labs:probe"),
  getConfig: () => ipcRenderer.invoke("config:get"),
  saveConfig: (config: {
    llmProvider?: "meridian" | "anthropic" | "openai" | "codex" | "omniroute";
    omnirouteBaseUrl?: string;
    omnirouteModel?: string;
    meridianBaseUrl?: string;
    meridianModel?: string;
    anthropicApiKey?: string;
    anthropicModel?: string;
    openaiApiKey?: string;
    openaiModel?: string;
    codexModel?: string;
    openaiImageModel?: string;
    useCheapestImageModel?: boolean;
    forceIpv4?: boolean;
    imageProvider?: "openai" | "local-sd-webui" | "mock";
    imageBaseUrl?: string;
    autoExportOnComplete?: boolean;
    checkForUpdates?: boolean;
    autoExportFormat?: "zip" | "folder";
    autoExportSkipPdfWhenHeadless?: boolean;
    patentApiKey?: string;
    patentBaseUrl?: string;
    useMockAgents?: boolean;
    simulationEngine?: "auto" | "openai" | "mock" | "external" | "disabled";
    simulationBaseUrl?: string;
    simulationApiKey?: string;
    simulationModel?: string;
    simulationSearchMode?: "bounded" | "extended";
    simulationTimeBudgetMinutes?: number;
    simulationViabilityThreshold?: number;
    simulationTimeoutMs?: number;
    simulationGuaranteeMode?: boolean;
    simulationAllowFallbackModel?: boolean;
    simulationProfile?: "auto" | "general" | "hardware" | "biotech" | "energy" | "software" | "manufacturing" | "aerospace";
    simulationParameterFocus?: string;
    simulationParameterRanges?: string;
    simulationExternalProviderId?: string;
    trellisBaseUrl?: string;
    trellisApiKey?: string;
    trellisHfToken?: string;
    trellisModel?: string;
    trellisMode?: "auto" | "cpu" | "gpu";
    cadProvider?: "primitive" | "text-to-cad" | "trellis-2" | "disabled";
  }) => ipcRenderer.invoke("config:save", config),
  getCodexStatus: () => ipcRenderer.invoke("codex:status"),
  detectConnections: () => ipcRenderer.invoke("setup:detect"),
  // Ask a local AI server what models it has, so the model does not have to be
  // typed from memory and a typo is caught before an analysis depends on it.
  listLocalModels: (baseUrl?: string) => ipcRenderer.invoke("local:list-models", baseUrl),
  getClaudeSigninStatus: () => ipcRenderer.invoke("claude:status"),
  connectAi: (payload: unknown) => invokeWithPlainError("setup:connect", payload),
  startCodexLogin: () => ipcRenderer.invoke("codex:login"),
  logoutCodex: () => ipcRenderer.invoke("codex:logout"),
  listOpenAiModels: () => ipcRenderer.invoke("openai:list-models"),
  getGpuInfo: () => ipcRenderer.invoke("system:get-gpu-info"),
  getOpenScadStatus: () => ipcRenderer.invoke("system:get-openscad"),
  listProjects: () => ipcRenderer.invoke("project:list"),
  createProject: (name: string) => ipcRenderer.invoke("project:create", name),
  deleteProject: (projectId: string) => ipcRenderer.invoke("project:delete", projectId),
  renameProject: (projectId: string, name: string) =>
    ipcRenderer.invoke("project:rename", projectId, name),
  recordRun: (projectId: string, status: string) =>
    ipcRenderer.invoke("run:record", projectId, status),
  getDraft: (projectId: string) => ipcRenderer.invoke("draft:get", projectId),
  saveDraft: (projectId: string, draft: DraftInput) =>
    ipcRenderer.invoke("draft:save", projectId, draft),
  getParsedIdea: (projectId: string) => ipcRenderer.invoke("parsed:get", projectId),
  saveParsedIdea: (projectId: string, parsed: ParsedIdeaInput) =>
    ipcRenderer.invoke("parsed:save", projectId, parsed),
  getProjectSettings: (projectId: string) =>
    ipcRenderer.invoke("settings:get", projectId),
  acceptDisclaimer: (projectId: string) =>
    ipcRenderer.invoke("settings:accept-disclaimer", projectId),
  startAnalysis: (payload: { projectId: string; forceReparse?: boolean } | string) =>
    invokeWithPlainError("analysis:start", payload),
  runSimulation: (payload: { projectId: string }) =>
    ipcRenderer.invoke("simulation:run", payload),
  cancelAnalysis: (jobId: string) => ipcRenderer.invoke("analysis:cancel", jobId),
  getLatestJob: (projectId: string) => ipcRenderer.invoke("analysis:latest", projectId),
  listJobs: (projectId: string) => ipcRenderer.invoke("analysis:list", projectId),
  getJob: (jobId: string) => ipcRenderer.invoke("analysis:get", jobId),
  exportJobPdf: (jobId: string) => ipcRenderer.invoke("analysis:export-pdf", jobId),
  showExport: (filePath: string) => ipcRenderer.invoke("shell:show-export", filePath),
  exportPitchPack: (jobId: string) =>
    ipcRenderer.invoke("report:export-pitch-pack", jobId),
  exportExecutivePdf: (jobId: string) =>
    ipcRenderer.invoke("report:export-exec-pdf", jobId),
  exportExecutiveReel: (jobId: string) =>
    ipcRenderer.invoke("report:export-exec-reel", jobId),
  generateRoadmapSop: (payload: {
    projectId: string;
    jobId: string;
    label: string;
    summary?: string;
    deliverable?: string;
  }) => ipcRenderer.invoke("roadmap:generate-sop", payload),
  generateAssumptionMap: (payload: { projectId: string; jobId: string }) =>
    ipcRenderer.invoke("report:generate-assumption-map", payload),
  listExperiments: (payload: { projectId: string; jobId?: string }) =>
    ipcRenderer.invoke("experiments:list", payload),
  saveExperiment: (payload: {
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
  }) => ipcRenderer.invoke("experiments:save", payload),
  listDecisions: (payload: { projectId: string; jobId?: string }) =>
    ipcRenderer.invoke("decisions:list", payload),
  addDecision: (payload: {
    projectId: string;
    jobId: string;
    decision: string;
    owner?: string;
    status?: "approved" | "hold" | "rejected" | "needs-review";
    rationale?: string;
  }) => ipcRenderer.invoke("decisions:add", payload),
  listEvidence: (projectId: string) => ipcRenderer.invoke("evidence:list", projectId),
  getLatestReport: (projectId: string) =>
    ipcRenderer.invoke("report:latest", projectId),
  getReportByJob: (jobId: string) => ipcRenderer.invoke("report:by-job", jobId),
  listReportMedia: (jobId: string) => ipcRenderer.invoke("media:list", jobId),
  listProjectMedia: (projectId: string) =>
    ipcRenderer.invoke("media:list-by-project", projectId),
  generateSimulationInfographic: (payload: { projectId: string; jobId: string; label?: string }) =>
    ipcRenderer.invoke("simulation:generate-infographic", payload),
  exportSimulationBom: (payload: { projectId: string; jobId: string; format?: "csv" | "json" }) =>
    ipcRenderer.invoke("simulation:export-bom", payload),
  generateBuildPlan: (payload: { projectId: string; jobId: string }) =>
    ipcRenderer.invoke("simulation:generate-build-plan", payload),
  generateReportImage: (payload: {
    projectId: string;
    jobId: string;
    prompt?: string;
    label?: string;
  }) => ipcRenderer.invoke("media:generate-image", payload),
  generateReportVideo: (payload: {
    projectId: string;
    jobId: string;
    prompt?: string;
    label?: string;
    durationS?: number;
  }) => ipcRenderer.invoke("media:generate-video", payload),
  getGrokStatus: () => ipcRenderer.invoke("grok:status"),
  startSimLab: (payload: { projectId: string; jobId: string; preset?: "quick" | "standard" | "overnight" }) =>
    ipcRenderer.invoke("simlab:start", payload),
  pauseSimLab: (runId: string) => ipcRenderer.invoke("simlab:pause", runId),
  resumeSimLab: (runId: string) => ipcRenderer.invoke("simlab:resume", runId),
  stopSimLab: (runId: string) => ipcRenderer.invoke("simlab:stop", runId),
  getSimLab: (runId: string) => ipcRenderer.invoke("simlab:get", runId),
  listSimLabs: (projectId: string) => ipcRenderer.invoke("simlab:list", projectId),
  onSimLabStatus: (callback: (payload: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on("simlab:events", listener);
    return () => ipcRenderer.removeListener("simlab:events", listener);
  },
  loadModel: (payload: { filePath: string }) => ipcRenderer.invoke("media:load-model", payload),
  exportReportBundle: (payload: {
    projectId: string;
    jobId: string;
    format?: "zip" | "folder";
    destination?: string;
    includePdf?: boolean;
  }) => ipcRenderer.invoke("report:export-bundle", payload),
  exportCompliancePack: (payload: { projectId: string; jobId: string }) =>
    ipcRenderer.invoke("report:export-compliance-pack", payload),
  exportRfqPack: (payload: {
    projectId: string;
    jobId: string;
    costOverrides?: Record<string, number>;
  }) => ipcRenderer.invoke("report:export-rfq-pack", payload),
  pickExportDestination: (payload: { format?: "zip" | "folder" }) =>
    ipcRenderer.invoke("dialog:pick-export-destination", payload),
  listReportBundles: (projectId: string) =>
    ipcRenderer.invoke("report:list-bundles", projectId),
  checkExternalSimulation: (payload?: { providerId?: string }) =>
    ipcRenderer.invoke("simulation:check-external", payload),
  listSimulationProviders: () => ipcRenderer.invoke("simulation-providers:list"),
  saveSimulationProvider: (payload: {
    id?: string;
    name?: string;
    baseUrl?: string;
    apiKey?: string;
  }) => ipcRenderer.invoke("simulation-providers:save", payload),
  deleteSimulationProvider: (payload: { id: string }) =>
    ipcRenderer.invoke("simulation-providers:delete", payload),
  checkTrellis: () => ipcRenderer.invoke("cad:check-trellis"),
  checkTrellisAuth: () => ipcRenderer.invoke("cad:check-trellis-auth"),
  generateBlueprint: (payload: { projectId: string; jobId: string; label?: string }) =>
    ipcRenderer.invoke("cad:generate-blueprint", payload),
  generateCadPreview: (payload: { projectId: string; jobId: string; label?: string }) =>
    ipcRenderer.invoke("cad:generate-preview", payload),
  exportPrototypeStl: (payload: { projectId: string; jobId: string; forceOpenScad?: boolean }) =>
    ipcRenderer.invoke("cad:export-stl", payload),
  exportGltf: (payload: { projectId: string; jobId: string }) =>
    ipcRenderer.invoke("cad:export-gltf", payload),
  exportBlueprintSvg: (payload: { projectId: string; jobId: string }) =>
    ipcRenderer.invoke("cad:export-blueprint-svg", payload),
  exportBlueprintPdf: (payload: { projectId: string; jobId: string }) =>
    ipcRenderer.invoke("cad:export-blueprint-pdf", payload),
  exportAnimation: (payload: { projectId: string; jobId: string }) =>
    ipcRenderer.invoke("cad:export-animation", payload),
  generateTrellisMesh: (payload: {
    projectId: string;
    jobId: string;
    mediaId?: string;
    label?: string;
  }) => ipcRenderer.invoke("cad:generate-trellis", payload),
  saveReportVideo: (payload: {
    projectId: string;
    jobId: string;
    label?: string;
    mime?: string;
    data: ArrayBuffer;
  }) => ipcRenderer.invoke("media:save-video", payload),
  onAnalysisStatus: (callback: (payload: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, payload: unknown) => {
      callback(payload);
    };
    ipcRenderer.on("analysis:status", listener);
    return () => ipcRenderer.removeListener("analysis:status", listener);
  },

  // Managed GPU runtime: detect hardware, install/remove Forge's own PyTorch
  // environment so the deep-learning labs need no manual pip install.
  detectGpu: () => ipcRenderer.invoke("gpu:detect"),
  installGpuRuntime: (options?: { packs?: ("boltz2" | "rfdiffusion")[] }) => ipcRenderer.invoke("gpu:install", options),
  cancelGpuInstall: () => ipcRenderer.invoke("gpu:cancel"),
  removeGpuRuntime: () => ipcRenderer.invoke("gpu:remove"),
  gpuWeightsStatus: () => ipcRenderer.invoke("gpu:weights-status"),
  downloadGpuWeights: () => ipcRenderer.invoke("gpu:download-weights"),
  onGpuProgress: (callback: (payload: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, payload: unknown) => {
      callback(payload);
    };
    ipcRenderer.on("gpu:progress", listener);
    return () => ipcRenderer.removeListener("gpu:progress", listener);
  },
});
