// Browser-only shim that emulates the Electron preload-injected `window.forge`
// API by calling our Fastify server. No-op when running inside Electron (preload
// already attached the real bridge).
import { buildExportFiles, type ExportKind, type ExportSource } from "../../desktop-main/src/exports/bundle.js";

const installed = (() => {
  if (typeof window === "undefined") return false;
  if ((window as any).forge) return false;

  // The launch key arrives in the URL fragment of the address Forge prints at
  // startup. Read it once, then take it out of the address bar and history so it
  // is not bookmarked, shared or left on screen. After the first session the
  // cookie is enough, so reloads work without it.
  let launchKey: string | null = null;
  const takeLaunchKey = () => {
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (!fragment.has("k")) return false;
    launchKey = fragment.get("k");
    fragment.delete("k");
    const rest = fragment.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search + (rest ? `#${rest}` : "")
    );
    return true;
  };
  takeLaunchKey();

  // Shown when this browser has neither the key nor a session. Without it the
  // page is an empty shell with every request refused and no reason given.
  const NOTICE_ID = "forge-launch-notice";
  const showLaunchNotice = (message: string) => {
    if (document.getElementById(NOTICE_ID)) return;
    const notice = document.createElement("div");
    notice.id = NOTICE_ID;
    notice.setAttribute("role", "alert");
    notice.style.cssText =
      "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;" +
      "justify-content:center;padding:24px;background:rgba(12,14,18,.92);color:#f4f5f7;" +
      "font:16px/1.5 system-ui,sans-serif;text-align:center";
    const box = document.createElement("div");
    box.style.maxWidth = "520px";
    const title = document.createElement("strong");
    title.textContent = "Open Forge from its own address";
    title.style.cssText = "display:block;font-size:20px;margin-bottom:10px";
    const text = document.createElement("p");
    text.textContent = message;
    text.style.margin = "0";
    box.append(title, text);
    notice.append(box);
    document.body.append(notice);
  };
  const hideLaunchNotice = () => document.getElementById(NOTICE_ID)?.remove();

  let sessionPromise: Promise<string> | null = null;
  const ensureSession = () => {
    if (!sessionPromise) {
      sessionPromise = fetch("/api/session", {
        credentials: "same-origin",
        cache: "no-store",
        headers: launchKey ? { "X-Forge-Launch": launchKey } : undefined,
      }).then(async (response) => {
        if (response.status === 401) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          const message =
            body?.error ?? "Open Forge from the address printed when it started.";
          showLaunchNotice(message);
          throw new Error(message);
        }
        if (!response.ok) throw new Error(`Local session failed (${response.status})`);
        const payload = (await response.json()) as { csrfToken?: unknown };
        if (typeof payload.csrfToken !== "string" || !payload.csrfToken) {
          throw new Error("Local session did not return a request token.");
        }
        hideLaunchNotice();
        (window as any).__forgeCsrfToken = payload.csrfToken;
        return payload.csrfToken;
      }).catch((error) => {
        sessionPromise = null;
        throw error;
      });
    }
    return sessionPromise;
  };

  // Pasting the printed address into a tab that is already open changes only
  // the fragment, which does not reload the page. Pick the key up and reload so
  // the app starts again with a session.
  window.addEventListener("hashchange", () => {
    if (!takeLaunchKey()) return;
    sessionPromise = null;
    void ensureSession().then(() => window.location.reload(), () => undefined);
  });

  const invokeRequest = async (
    name: string,
    args: unknown[],
    retried: boolean
  ): Promise<any> => {
    const csrfToken = await ensureSession();
    const response = await fetch(`/api/ipc/${encodeURIComponent(name)}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Forge-CSRF": csrfToken,
      },
      body: JSON.stringify({ args }),
    });
    if (response.status === 401 && !retried) {
      sessionPromise = null;
      return invokeRequest(name, args, true);
    }
    let payload: any;
    try {
      payload = await response.json();
    } catch {
      throw new Error(`IPC ${name}: non-JSON response (${response.status})`);
    }
    if (!response.ok || payload?.ok === false) {
      throw new Error(payload?.error ?? `IPC ${name} failed (${response.status})`);
    }
    return payload.result;
  };

  const invoke = (name: string, ...args: unknown[]): Promise<any> =>
    invokeRequest(name, args, false);

  // Trigger a browser download for a file path that lives on the server's filesystem.
  // The /api/download endpoint enforces that the path is inside an allowed root.
  const downloadFromServer = async (filePath: string, suggestedName?: string) => {
    if (!filePath || typeof filePath !== "string") return;
    const csrfToken = await ensureSession();
    const url = `/api/download?path=${encodeURIComponent(filePath)}${
      suggestedName ? `&name=${encodeURIComponent(suggestedName)}` : ""
    }`;
    try {
      const response = await fetch(url, {
        credentials: "same-origin",
        headers: { "X-Forge-CSRF": csrfToken },
      });
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        console.warn(`download failed (${response.status}): ${body}`);
        return;
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = suggestedName ?? filePath.split(/[/\\]/).pop() ?? "download";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
        a.remove();
      }, 1500);
    } catch (error) {
      console.warn("download error:", error);
    }
  };

  const downloadBlob = (blob: Blob, fileName: string) => {
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      a.remove();
    }, 1500);
  };

  // CAD exports (glTF, blueprint SVG/PDF, animation) are built here in the
  // browser from the report's export source with the same pure builders the
  // desktop app uses, then downloaded; no server-side file or printToPDF.
  // Each is named by the desktop IPC channel it stands in for, but that
  // channel is never called: only cad:export-source goes to the server.
  // Returns the downloaded file names keyed like the desktop's saved paths.
  const BROWSER_CAD_EXPORTS = {
    "cad:export-gltf": "gltf",
    "cad:export-blueprint-svg": "blueprint-svg",
    "cad:export-blueprint-pdf": "blueprint-pdf",
    "cad:export-animation": "animation",
  } as const satisfies Record<
    ForgeCadExportChannels[Exclude<keyof ForgeCadExportChannels, "exportPrototypeStl">],
    ExportKind
  >;

  const exportInBrowser = async (channel: keyof typeof BROWSER_CAD_EXPORTS, payload: unknown) => {
    const kind = BROWSER_CAD_EXPORTS[channel];
    const source: ExportSource = await invoke("cad:export-source", payload);
    const jobId = String((payload as { jobId?: unknown } | null)?.jobId ?? "");
    const files = buildExportFiles(kind, source, jobId);
    const saved: Record<string, string> = {};
    for (const file of files) {
      const body = typeof file.data === "string" ? file.data : new Uint8Array(file.data);
      downloadBlob(new Blob([body], { type: file.mime }), file.fileName);
      saved[`${file.role}Path`] = file.fileName;
    }
    return saved as any;
  };

  type StatusListener = (payload: unknown) => void;
  const statusListeners = new Set<StatusListener>();
  let evtSource: EventSource | null = null;

  const ensureEventStream = async () => {
    await ensureSession();
    if (evtSource) return;
    evtSource = new EventSource("/api/events", {
      withCredentials: true,
    });
    evtSource.addEventListener("ipc", (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as {
          channel: string;
          payload: unknown;
        };
        if (data.channel === "analysis:status") {
          for (const listener of statusListeners) listener(data.payload);
        }
      } catch {
        /* ignore */
      }
    });
    evtSource.onerror = () => {
      evtSource?.close();
      evtSource = null;
      sessionPromise = null;
      if (statusListeners.size > 0) {
        window.setTimeout(() => void ensureEventStream(), 1000);
      }
    };
  };

  const forge = {
    __webMode: true as const,
    ping: () => "pong",

    // System / config
    getConfig: () => invoke("config:get"),
    saveConfig: (config: unknown) => invoke("config:save", config),
    getCodexStatus: () => invoke("codex:status"),
    detectConnections: () => invoke("setup:detect"),
    listLocalModels: (baseUrl?: string) => invoke("local:list-models", baseUrl),
    getClaudeSigninStatus: () => invoke("claude:status"),
    connectAi: (payload: unknown) => invoke("setup:connect", payload),
    startCodexLogin: async () => {
      const authWindow = window.open("about:blank", "_blank");
      if (authWindow) authWindow.opener = null;
      try {
        const result = await invoke("codex:login");
        if (authWindow && typeof result?.authUrl === "string") {
          authWindow.location.replace(result.authUrl);
        } else if (typeof result?.authUrl === "string") {
          window.open(result.authUrl, "_blank", "noopener,noreferrer");
        }
        return result;
      } catch (error) {
        authWindow?.close();
        throw error;
      }
    },
    logoutCodex: () => invoke("codex:logout"),
    listOpenAiModels: () => invoke("openai:list-models"),
    getGpuInfo: () => invoke("system:get-gpu-info"),
    getOpenScadStatus: () => invoke("system:get-openscad"),

    // Projects
    listProjects: () => invoke("project:list"),
    createProject: (name: string) => invoke("project:create", name),
    deleteProject: (projectId: string) => invoke("project:delete", projectId),
    renameProject: (projectId: string, name: string) =>
      invoke("project:rename", projectId, name),
    recordRun: (projectId: string, status: string) =>
      invoke("run:record", projectId, status),

    // Drafts / parsed idea
    getDraft: (projectId: string) => invoke("draft:get", projectId),
    saveDraft: (projectId: string, draft: unknown) =>
      invoke("draft:save", projectId, draft),
    getParsedIdea: (projectId: string) => invoke("parsed:get", projectId),
    saveParsedIdea: (projectId: string, parsed: unknown) =>
      invoke("parsed:save", projectId, parsed),

    checkForUpdate: () => invoke("app:check-update"),
    testResearch: (query: string) => invoke("research:test", query),
    openResearchBrowser: () => invoke("research:open"),
    getResearchBrowser: () => invoke("research:browser"),

    // Settings
    getProjectSettings: (projectId: string) => invoke("settings:get", projectId),
    acceptDisclaimer: (projectId: string) =>
      invoke("settings:accept-disclaimer", projectId),

    // Analysis
    startAnalysis: (payload: unknown) => invoke("analysis:start", payload),
    runSimulation: (payload: unknown) => invoke("simulation:run", payload),
    cancelAnalysis: (jobId: string) => invoke("analysis:cancel", jobId),
    getLatestJob: (projectId: string) => invoke("analysis:latest", projectId),
    listJobs: (projectId: string) => invoke("analysis:list", projectId),
    getJob: (jobId: string) => invoke("analysis:get", jobId),
    exportJobPdf: async (jobId: string) => {
      const filePath: string = await invoke("analysis:export-pdf", jobId);
      await downloadFromServer(filePath, `forge-${jobId}.pdf`);
      return filePath;
    },
    exportPitchPack: async (jobId: string) => {
      const filePath: string = await invoke("report:export-pitch-pack", jobId);
      await downloadFromServer(filePath, `pitch-pack-${jobId}.pdf`);
      return filePath;
    },
    exportExecutivePdf: async (jobId: string) => {
      const filePath: string = await invoke("report:export-exec-pdf", jobId);
      await downloadFromServer(filePath, `executive-${jobId}.pdf`);
      return filePath;
    },
    exportExecutiveReel: async (jobId: string) => {
      const filePath: string = await invoke("report:export-exec-reel", jobId);
      await downloadFromServer(filePath, `executive-reel-${jobId}.mp4`);
      return filePath;
    },

    // Reports
    generateRoadmapSop: (payload: unknown) => invoke("roadmap:generate-sop", payload),
    generateAssumptionMap: (payload: unknown) =>
      invoke("report:generate-assumption-map", payload),
    listExperiments: (payload: unknown) => invoke("experiments:list", payload),
    saveExperiment: (payload: unknown) => invoke("experiments:save", payload),
    listDecisions: (payload: unknown) => invoke("decisions:list", payload),
    addDecision: (payload: unknown) => invoke("decisions:add", payload),
    listEvidence: (projectId: string) => invoke("evidence:list", projectId),
    getLatestReport: (projectId: string) => invoke("report:latest", projectId),
    getReportByJob: (jobId: string) => invoke("report:by-job", jobId),

    // Media
    listReportMedia: (jobId: string) => invoke("media:list", jobId),
    listProjectMedia: (projectId: string) =>
      invoke("media:list-by-project", projectId),
    generateSimulationInfographic: (payload: unknown) =>
      invoke("simulation:generate-infographic", payload),
    exportSimulationBom: async (payload: unknown) => {
      const filePath: string = await invoke("simulation:export-bom", payload);
      await downloadFromServer(filePath);
      return filePath;
    },
    generateBuildPlan: (payload: unknown) =>
      invoke("simulation:generate-build-plan", payload),
    generateReportImage: (payload: unknown) =>
      invoke("media:generate-image", payload),
    loadModel: (payload: unknown) => invoke("media:load-model", payload),
    exportReportBundle: async (payload: unknown) => {
      const result: any = await invoke("report:export-bundle", payload);
      const filePath = typeof result === "string" ? result : result?.bundlePath;
      if (filePath) await downloadFromServer(filePath);
      return result;
    },
    exportCompliancePack: async (payload: unknown) => {
      const filePath: string = await invoke("report:export-compliance-pack", payload);
      await downloadFromServer(filePath);
      return filePath;
    },
    exportRfqPack: async (payload: unknown) => {
      const filePath: string = await invoke("report:export-rfq-pack", payload);
      await downloadFromServer(filePath);
      return filePath;
    },
    pickExportDestination: (payload: unknown) =>
      invoke("dialog:pick-export-destination", payload),
    listReportBundles: (projectId: string) => invoke("report:list-bundles", projectId),

    // Simulation providers / external
    checkExternalSimulation: (payload: unknown) =>
      invoke("simulation:check-external", payload),
    listSimulationProviders: () => invoke("simulation-providers:list"),
    saveSimulationProvider: (payload: unknown) =>
      invoke("simulation-providers:save", payload),
    deleteSimulationProvider: (payload: unknown) =>
      invoke("simulation-providers:delete", payload),

    // CAD
    checkTrellis: () => invoke("cad:check-trellis"),
    checkTrellisAuth: () => invoke("cad:check-trellis-auth"),
    generateBlueprint: (payload: unknown) => invoke("cad:generate-blueprint", payload),
    generateCadPreview: (payload: unknown) => invoke("cad:generate-preview", payload),
    exportPrototypeStl: async (payload: unknown) => {
      const result: any = await invoke("cad:export-stl", payload);
      const stlPath = typeof result === "string" ? result : result?.stlPath;
      if (stlPath) await downloadFromServer(stlPath);
      return result;
    },
    exportGltf: (payload: unknown) => exportInBrowser("cad:export-gltf", payload),
    exportBlueprintSvg: (payload: unknown) => exportInBrowser("cad:export-blueprint-svg", payload),
    exportBlueprintPdf: (payload: unknown) => exportInBrowser("cad:export-blueprint-pdf", payload),
    exportAnimation: (payload: unknown) => exportInBrowser("cad:export-animation", payload),
    generateTrellisMesh: (payload: unknown) => invoke("cad:generate-trellis", payload),

    // Video upload
    saveReportVideo: (payload: unknown) => invoke("media:save-video", payload),

    // Streaming status (SSE)
    onAnalysisStatus: (callback: StatusListener) => {
      statusListeners.add(callback);
      void ensureEventStream();
      return () => statusListeners.delete(callback);
    },
  };

  (window as any).forge = forge;
  return true;
})();

export {};
