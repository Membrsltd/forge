import React, { useCallback, useEffect, useRef, useState } from "react";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./design/tokens.css";
import "./design/globals.css";
import "./app.css";
import "./design/overrides.css";
import "./design/theme.css";
import { IdeaBrief } from "./features/idea-wizard/IdeaBrief";
import { Home } from "./features/home/Home";
import { ProjectDetails } from "./features/projects/ProjectDetails";
import { ProjectResult } from "./features/projects/ProjectResult";
import { AnalysisProgress } from "./features/analysis/AnalysisProgress";
import { ReportViewer } from "./features/report/ReportViewer";
import { Settings, SettingsSection } from "./features/settings/Settings";
import { Sidebar } from "./features/shell/Sidebar";
import { DisclaimerDialog } from "./features/shell/DisclaimerDialog";
import { Toaster } from "./features/shell/Toaster";
import { GuidedSetup } from "./features/setup/GuidedSetup";
import { SimulatorLabPage } from "./features/simulator-lab/SimulatorLabPage";
import { createMockSimLabSource } from "./features/simulator-lab/mockSimLabSource";
import {
  createIpcSimLabSource,
  emptySimLabStatus,
  onSimLabSetup,
  simLabChannelsAvailable,
} from "./features/simulator-lab/ipcSimLabSource";
import type { SimLabJob, SimLabSource } from "./features/simulator-lab/simlabContract";
import { Icon } from "./features/common/Icon";
import { createDemoProject } from "./features/projects/demoProject";
import { CHECKING, ConnectionState, loadConnection } from "./lib/connection";
import { ensureProjectDisclaimer, acceptDisclaimerFor } from "./lib/disclaimer";
import { resolveVerdict, Verdict } from "./lib/verdict";
import { backLabel, projectBackTarget } from "./features/shell/backPaths";
import { runEndFromStatus, runModeFromStages, type ActiveRun, type RunEnd } from "./features/shell/runs";

export type Project = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  draftUpdatedAt: string | null;
  lastRunAt: string | null;
};

export type ProjectSummary = {
  projectId: string;
  verdict: Verdict;
  score?: number;
  confidence?: number;
  summary?: string;
  nextStep?: string;
  topRisk?: string;
  evidenceCount?: number;
  updatedAt?: string;
};

type View = "home" | "brief" | "details" | "workshop" | "simlab" | "progress" | "report" | "settings" | "setup";

type AnalysisOptions = { forceReparse?: boolean; mode?: "analysis" | "simulation" };

const loadSummaries = async (items: Project[]) => {
  const api = window.forge;
  if (!api?.getLatestReport) {
    return {};
  }
  const results = await Promise.allSettled(
    items
      .filter((project) => project.lastRunAt)
      .map(async (project) => {
        const report = await api.getLatestReport(project.id);
        if (!report) {
          return null;
        }
        const payload = report.payload as typeof report.payload & {
          decision?: { verdict?: string; confidence?: number };
          risks?: string[];
        };
        const score = payload.scorecard?.overall;
        return {
          projectId: project.id,
          verdict: resolveVerdict(payload.decision?.verdict, score),
          score,
          confidence: payload.decision?.confidence,
          summary: payload.summary,
          nextStep: payload.prototypePlan?.[0],
          topRisk: payload.risks?.[0],
          evidenceCount: payload.evidence?.count,
          updatedAt: payload.generatedAt,
        } satisfies ProjectSummary;
      })
  );
  const next: Record<string, ProjectSummary> = {};
  results.forEach((result) => {
    if (result.status === "fulfilled" && result.value) {
      next[result.value.projectId] = result.value;
    }
  });
  return next;
};

export const App = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [summaries, setSummaries] = useState<Record<string, ProjectSummary>>({});
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [simlabError, setSimlabError] = useState<string | null>(null);
  /*
   * What the lab is doing while it sets a run up.
   *
   * Setting one up takes the better part of a minute — resolving the target,
   * reading hundreds of measurements, building molecules, fitting a model —
   * and the screen said "Starting the Simulator Lab…" for all of it, which
   * reads as a hang rather than as work.
   */
  const [simlabSetupStep, setSimlabSetupStep] = useState<string | null>(null);
  useEffect(() => onSimLabSetup(setSimlabSetupStep), []);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [view, setView] = useState<View>("home");
  // The Simulator Lab's source: the built-in mock until member A's channels land.
  const [simlabSource, setSimlabSource] = useState<SimLabSource | null>(null);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("ai");
  const [analysisOptions, setAnalysisOptions] = useState<AnalysisOptions>({ mode: "analysis" });
  const [runKey, setRunKey] = useState(0);
  const [skipAutoConceptByProject, setSkipAutoConceptByProject] = useState<Record<string, boolean>>({});
  const [reportTarget, setReportTarget] = useState<{ projectId: string; jobId?: string } | null>(null);
  const [connection, setConnection] = useState<ConnectionState>(CHECKING);
  const [update, setUpdate] = useState<{ latest: string; url: string } | null>(null);

  // One quiet check a few seconds after launch; the backend honours the opt-out.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void window.forge
        ?.checkForUpdate?.()
        .then((info) => {
          if (info?.status === "available" && info.latest && info.url) {
            setUpdate({ latest: info.latest, url: info.url });
          }
        })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, []);
  const [pendingRun, setPendingRun] = useState<{
    projectId: string;
    options: AnalysisOptions;
    skipAutoConcept?: boolean;
  } | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [reportReturn, setReportReturn] = useState<"details" | "workshop">("details");
  // Where Settings' back link goes (the page it was opened from), and where
  // setup returns to (Settings when it was opened from there).
  const [settingsReturn, setSettingsReturn] = useState<View>("home");
  const [setupReturn, setSetupReturn] = useState<View>("home");
  // Analyses keep running in the main process when you navigate away, so the
  // shell tracks them: the sidebar shows what is running and re-opening the
  // idea shows the same run instead of starting another.
  // Each running job with its kind, so reopening it shows the right page.
  const [activeRuns, setActiveRuns] = useState<Record<string, ActiveRun>>({});
  // How each idea's last run ended, for the sidebar while its page is still open.
  const [runEnds, setRunEnds] = useState<Record<string, RunEnd>>({});
  const [attachJobId, setAttachJobId] = useState<string | undefined>(undefined);
  const mainRef = useRef<HTMLElement | null>(null);
  const hasMountedRef = useRef(false);

  const reloadProjects = useCallback(async () => {
    setProjectsError(null);
    try {
      if (!window.forge?.listProjects) {
        throw new Error("unavailable");
      }
      const items = await window.forge.listProjects();
      setProjects(items);
      setActiveProject((current) => (current ? items.find((item) => item.id === current.id) ?? current : current));
      setSummaries(await loadSummaries(items));
    } catch {
      setProjectsError("Your projects could not be loaded. Try again.");
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  const reloadConnection = useCallback(async () => {
    try {
      setConnection(await loadConnection());
    } catch {
      setConnection({ kind: "none", label: "No AI connected", detail: "The AI connection could not be checked." });
    }
  }, []);

  // After a reload, find analyses that are still running so they are shown as running, not as drafts.
  const restoredRuns = useRef(false);
  useEffect(() => {
    if (restoredRuns.current || projects.length === 0) return;
    restoredRuns.current = true;
    const api = window.forge as any;
    if (!api?.getLatestJob) return;
    void Promise.all(
      projects.slice(0, 40).map(async (project) => {
        try {
          const job = await api.getLatestJob(project.id);
          return job && (job.status === "running" || job.status === "queued")
            ? ([project.id, { jobId: job.id, mode: runModeFromStages(job.stages) }] as const)
            : null;
        } catch {
          return null;
        }
      })
    ).then((found) => {
      const running = found.filter((entry): entry is readonly [string, ActiveRun] => entry !== null);
      if (running.length === 0) return;
      setActiveRuns((prev) => ({ ...Object.fromEntries(running), ...prev }));
    });
  }, [projects]);

  const [setupFirstRun, setSetupFirstRun] = useState(false);
  useEffect(() => {
    // First launch: nothing connected and no ideas yet, so offer the guided setup once.
    void Promise.all([reloadProjects(), loadConnection().catch(() => null)]).then(([, current]) => {
      if (current) setConnection(current);
      let seen = false;
      try {
        seen = window.localStorage.getItem("forge.setupSeen") === "1";
      } catch {
        seen = false;
      }
      if (!seen && current?.kind === "none") {
        setSetupFirstRun(true);
        setView((view) => (view === "home" ? "setup" : view));
      }
    });
  }, [reloadProjects]);

  const closeSetup = () => {
    try {
      window.localStorage.setItem("forge.setupSeen", "1");
    } catch {
      // Private browsing: the setup may be offered again next time.
    }
    setSetupFirstRun(false);
    setView(setupReturn);
    setSetupReturn("home");
  };

  useEffect(() => {
    const api = window.forge;
    if (!api?.onAnalysisStatus) return undefined;
    return api.onAnalysisStatus((payload) => {
      const data = payload as { jobId?: string; projectId?: string; jobStatus?: string; stages?: Record<string, string> };
      if (!data?.jobId || !data.projectId || !data.jobStatus) return;
      const projectId = data.projectId;
      const jobId = data.jobId;
      const jobStatus = data.jobStatus;
      if (jobStatus === "running" || jobStatus === "queued") {
        const mode = runModeFromStages(data.stages);
        setActiveRuns((prev) =>
          prev[projectId]?.jobId === jobId ? prev : { ...prev, [projectId]: { jobId, mode } },
        );
        setRunEnds((prev) => {
          if (!(projectId in prev)) return prev;
          const next = { ...prev };
          delete next[projectId];
          return next;
        });
        return;
      }
      setActiveRuns((prev) => {
        if (prev[projectId]?.jobId !== jobId) return prev;
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setRunEnds((prev) => ({ ...prev, [projectId]: runEndFromStatus(jobStatus) }));
      void reloadProjects();
      // The desktop app tells you an analysis has finished through the system
      // itself (main.ts): a notification, and the taskbar or Dock icon.
    });
  }, [reloadProjects]);

  // Menu items and their shortcuts (File > New idea, Settings, View > sidebar)
  // arrive here from the main process. A ref keeps the handlers current
  // without re-subscribing on every render.
  const shellCommands = useRef<Record<string, () => void>>({});
  useEffect(() => {
    return window.forge?.onShellCommand?.((command) => shellCommands.current[command]?.());
  }, []);

  const navigate = (update: () => void) => {
    setNavOpen(false);
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (document.startViewTransition && !reduceMotion) {
      document.startViewTransition(update);
    } else {
      update();
    }
  };

  useEffect(() => {
    const titles: Record<View, string> = {
      settings: "Settings · Forge",
      setup: "Set up your AI · Forge",
      home: "Forge",
      brief: `${activeProject?.name ?? "New idea"} · Forge`,
      details: `${activeProject?.name ?? "Project"} · Forge`,
      workshop: `Workshop · ${activeProject?.name ?? "Project"} · Forge`,
      simlab: `Simulator Lab · ${activeProject?.name ?? "Project"} · Forge`,
      progress: `Analysing ${activeProject?.name ?? "idea"} · Forge`,
      report: `Report · ${activeProject?.name ?? "Project"} · Forge`,
    };
    document.title = titles[view];
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    mainRef.current?.scrollTo({ top: 0 });
    mainRef.current?.focus({ preventScroll: true });
  }, [activeProject?.id, view]);

  const goHome = () => {
    navigate(() => {
      setActiveProject(null);
      setView("home");
    });
    void reloadProjects();
  };

  const openProject = (project: Project) => {
    const runningJob = activeRuns[project.id];
    navigate(() => {
      setActiveProject(project);
      if (runningJob) {
        // Reattach as the same kind of run: a scenario run stays a scenario run.
        setAttachJobId(runningJob.jobId);
        setAnalysisOptions({ mode: runningJob.mode });
        setRunKey((value) => value + 1);
        setView("progress");
        return;
      }
      // A project with no result yet goes straight to its brief; that is the
      // only useful thing to do with it.
      setView(project.lastRunAt ? "details" : "brief");
    });
  };

  const openSettings = (section: SettingsSection = "ai") => {
    // A finished check has nothing to come back to: return to the idea instead.
    const from: View =
      view === "progress" && !(activeProject && activeRuns[activeProject.id])
        ? projectBackTarget(Boolean(activeProject?.lastRunAt))
        : view;
    navigate(() => {
      if (view !== "settings" && view !== "setup") setSettingsReturn(from);
      setSettingsSection(section);
      setView("settings");
    });
  };

  const leaveSettings = () => {
    // Going back to a check reattaches to the run, rather than starting one.
    if (settingsReturn === "progress" && activeProject) {
      openProject(activeProject);
      return;
    }
    navigate(() => setView(activeProject || settingsReturn === "home" ? settingsReturn : "home"));
  };

  const openSetupFromSettings = () =>
    navigate(() => {
      setSetupReturn("settings");
      setView("setup");
    });

  const beginRun = (projectId: string, options: AnalysisOptions, skipAutoConcept = false) => {
    setRunEnds((prev) => {
      if (!(projectId in prev)) return prev;
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
    navigate(() => {
      setAttachJobId(undefined);
      setAnalysisOptions(options);
      setRunKey((value) => value + 1);
      setView("progress");
    });
    if (skipAutoConcept && options.forceReparse) {
      setSkipAutoConceptByProject((prev) => ({ ...prev, [projectId]: true }));
    }
  };

  /** Every route into an analysis goes through here so none can dead-end. */
  const requestRun = async (projectId: string, options: AnalysisOptions, skipAutoConcept = false) => {
    const running = activeRuns[projectId];
    if (running) {
      navigate(() => {
        setAttachJobId(running.jobId);
        setAnalysisOptions({ mode: running.mode });
        setRunKey((value) => value + 1);
        setView("progress");
      });
      return;
    }
    if (connection.kind === "none") {
      // Without an AI there is nothing to run; take them to where they fix that.
      openSettings("ai");
      return;
    }
    try {
      if (await ensureProjectDisclaimer(projectId)) {
        beginRun(projectId, options, skipAutoConcept);
        return;
      }
    } catch {
      // Fall through and ask; accepting will retry the write.
    }
    setPendingRun({ projectId, options, skipAutoConcept });
  };

  const handleCreateFromIdea = async (ideaText: string, title: string, summary: string) => {
    const api = window.forge;
    if (!api?.createProject || !api.saveDraft) {
      throw new Error("Project tools are unavailable in this build.");
    }
    const created = await api.createProject(title);
    try {
      await api.saveDraft(created.id, {
        title,
        summary,
        description: ideaText,
        constraints: "",
        assumptions: "",
        targetUsers: "",
        environment: "",
      });
    } catch (error) {
      await api.deleteProject?.(created.id).catch(() => undefined);
      throw error;
    }
    void reloadProjects();
    navigate(() => {
      setActiveProject({ ...created, draftUpdatedAt: new Date().toISOString() });
      setView("brief");
    });
  };

  const handleDemo = async () => {
    const api = window.forge as any;
    const current = (await api?.getConfig?.()) ?? {};
    await api?.saveConfig?.({ ...current, useMockAgents: true });
    const project = await createDemoProject();
    await reloadConnection();
    void reloadProjects();
    setActiveProject(project);
    if (await ensureProjectDisclaimer(project.id).catch(() => false)) {
      beginRun(project.id, { mode: "analysis" });
    } else {
      setPendingRun({ projectId: project.id, options: { mode: "analysis" } });
    }
  };

  const handleDeleteProject = async (project: Project) => {
    await window.forge?.deleteProject(project.id);
    if (activeProject?.id === project.id) {
      setActiveProject(null);
      setView("home");
    }
    await reloadProjects();
  };

  const backToProject = () => {
    navigate(() => setView(activeProject?.lastRunAt ? "details" : "brief"));
    void reloadProjects();
  };

  shellCommands.current = {
    "new-idea": goHome,
    settings: () => openSettings(),
    "toggle-sidebar": () => setSidebarHidden((hidden) => !hidden),
  };

  return (
    <div className={`shell ${navOpen ? "shell--nav-open" : ""} ${sidebarHidden ? "shell--sidebar-hidden" : ""}`}>
      {/* Where the system's title bar would be. Empty on purpose: it is the
          part of the window you drag, and the system draws its own buttons
          over it. Only shown when the page runs to the top of the window. */}
      <div className="shell__titlebar" aria-hidden="true" />
      <a className="shell__skip" href="#main-content">
        Skip to content
      </a>
      <Sidebar
        projects={projects}
        summaries={summaries}
        runningProjectIds={Object.keys(activeRuns)}
        endedRuns={runEnds}
        loading={projectsLoading}
        activeProjectId={view === "home" || view === "settings" || view === "setup" ? null : activeProject?.id ?? null}
        view={view}
        connection={connection}
        onHome={goHome}
        onOpenProject={openProject}
        onOpenSettings={openSettings}
      />
      <button
        type="button"
        className="shell__scrim"
        aria-label="Close menu"
        tabIndex={navOpen ? 0 : -1}
        onClick={() => setNavOpen(false)}
      />
      <main
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
        className="shell__main"
      >
        <div className="shell__mobile-bar">
          <button type="button" className="icon-button" onClick={() => setNavOpen(true)} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <strong>Forge</strong>
        </div>
        {update && (
          <div className="update-bar" role="status">
            <Icon name="info" size={18} />
            <span>
              Version {update.latest} is available.{" "}
              <a href={update.url} target="_blank" rel="noreferrer">
                See what’s new and download
              </a>
            </span>
            <button type="button" className="icon-button" onClick={() => setUpdate(null)} aria-label="Dismiss update notice">
              <Icon name="x" size={16} />
            </button>
          </div>
        )}
        <div className={`shell__page shell__page--${view}`}>
          {view === "setup" ? (
            <GuidedSetup
              firstRun={setupFirstRun}
              onConnected={reloadConnection}
              onUseDemo={async () => {
                closeSetup();
                await handleDemo();
              }}
              onSkip={closeSetup}
              onBack={setupReturn === "settings" ? closeSetup : undefined}
              backLabel={backLabel("settings")}
              onOpenSettings={() => {
                closeSetup();
                openSettings("ai");
              }}
            />
          ) : view === "home" || !activeProject ? (
            view === "settings" ? (
              <Settings
                section={settingsSection}
                onSectionChange={setSettingsSection}
                connection={connection}
                onConnectionChanged={reloadConnection}
                onTryDemo={handleDemo}
                onGuidedSetup={openSetupFromSettings}
                onBack={leaveSettings}
                backLabel={backLabel(settingsReturn)}
              />
            ) : (
              <Home
                projects={projects}
                summaries={summaries}
                loading={projectsLoading}
                error={projectsError}
                connection={connection}
                onRetry={reloadProjects}
                onCreate={handleCreateFromIdea}
                onDemo={handleDemo}
                onOpen={openProject}
                onDelete={handleDeleteProject}
                onOpenSettings={openSettings}
              />
            )
          ) : view === "settings" ? (
            <Settings
              section={settingsSection}
              onSectionChange={setSettingsSection}
              connection={connection}
              onConnectionChanged={reloadConnection}
              onTryDemo={handleDemo}
              onGuidedSetup={openSetupFromSettings}
              onBack={leaveSettings}
              backLabel={backLabel(settingsReturn)}
            />
          ) : view === "brief" ? (
            <IdeaBrief
              key={activeProject.id}
              project={activeProject}
              connection={connection}
              onBack={activeProject.lastRunAt ? () => navigate(() => setView("details")) : goHome}
              onRenamed={(project) => {
                setActiveProject(project);
                void reloadProjects();
              }}
              onStart={(options) => beginRun(activeProject.id, { ...options, mode: "analysis" })}
              onUseDemo={async () => {
                const api = window.forge as any;
                const current = (await api?.getConfig?.()) ?? {};
                await api?.saveConfig?.({ ...current, useMockAgents: true });
                await reloadConnection();
              }}
              onOpenSettings={openSettings}
            />
          ) : view === "details" ? (
            <ProjectResult
              key={activeProject.id}
              project={activeProject}
              onBack={goHome}
              onEditIdea={() => navigate(() => setView("brief"))}
              onRunAgain={() => void requestRun(activeProject.id, { forceReparse: false, mode: "analysis" })}
              onRunScenarios={() => void requestRun(activeProject.id, { forceReparse: false, mode: "simulation" })}
              onOpenReport={(target) => {
                navigate(() => {
                  setReportTarget(target);
                  setReportReturn("details");
                  setView("report");
                });
              }}
              onOpenWorkshop={() => navigate(() => setView("workshop"))}
              onOpenSimulatorLab={(jobId) =>
                navigate(() => {
                  // The app runs the real lab; the browser build has no
                  // channels, so it falls back to the mock, which says so.
                  if (!simLabChannelsAvailable()) {
                    setSimlabSource(createMockSimLabSource());
                    setView("simlab");
                    return;
                  }
                  setSimlabSource(null);
                  setSimlabError(null);
                  // Cleared with the rest. It was kept from the run before, so
                  // a new one opened on that run's last line — "Drawing the
                  // structures" — before its own first message arrived.
                  setSimlabSetupStep(null);
                  setView("simlab");
                  void (async () => {
                    try {
                      const api = window.forge as unknown as {
                        startSimLab: (p: { projectId: string; jobId: string }) => Promise<SimLabJob>;
                        getSimLab: (id: string) => Promise<unknown>;
                      };
                      const run = await api.startSimLab({ projectId: activeProject.id, jobId });
                      if (!run?.id) {
                        // The channel answered without a run. Nothing real to
                        // show, so fall back to the sample, which says on the
                        // page that it is one.
                        setSimlabSource(createMockSimLabSource());
                        return;
                      }
                      setSimlabSource(
                        createIpcSimLabSource({
                          job: run,
                          initialStatus: emptySimLabStatus(run.id),
                        })
                      );
                    } catch (error) {
                      // Starting can refuse for a good reason — a verdict with
                      // no number to aim at — so the reason is shown, not swallowed.
                      setSimlabError(
                        error instanceof Error ? error.message : "The Simulator Lab could not be started."
                      );
                      setView("details");
                    }
                  })();
                })
              }
              onOpenSettings={() => openSettings("ai")}
            />
          ) : view === "simlab" ? (
            simlabSource ? (
              <SimulatorLabPage
                key={activeProject.id}
                projectName={activeProject.name}
                source={simlabSource}
                sample={simlabSource.mock === true}
                onBack={() => navigate(() => setView("details"))}
              />
            ) : (
              <section className="simlab">
                <p className={simlabError ? "callout callout--nogo" : "simlab__muted"} role="status">
                  {simlabError ?? (simlabSetupStep ? `${simlabSetupStep}…` : "Starting the Simulator Lab…")}
                </p>
                <button type="button" className="btn btn--secondary" onClick={() => navigate(() => setView("details"))}>
                  Back to the result
                </button>
              </section>
            )
          ) : view === "workshop" ? (
            <ProjectDetails
              key={activeProject.id}
              project={activeProject}
              onBack={() => navigate(() => setView("details"))}
              onOpenWizard={() => navigate(() => setView("brief"))}
              onRunAnalysis={(options) => void requestRun(activeProject.id, { ...options, mode: "analysis" }, true)}
              onRunSimulation={() => void requestRun(activeProject.id, { forceReparse: false, mode: "simulation" })}
              onViewReport={(target) => {
                navigate(() => {
                  setReportTarget(target);
                  setReportReturn("workshop");
                  setView("report");
                });
              }}
              onProjectUpdated={(project) => {
                setActiveProject(project);
                void reloadProjects();
              }}
              onDeleted={goHome}
              skipAutoConcept={Boolean(skipAutoConceptByProject[activeProject.id])}
              onConsumeSkipAutoConcept={() => {
                setSkipAutoConceptByProject((prev) => {
                  if (!prev[activeProject.id]) {
                    return prev;
                  }
                  const next = { ...prev };
                  delete next[activeProject.id];
                  return next;
                });
              }}
            />
          ) : view === "progress" ? (
            <AnalysisProgress
              key={`${activeProject.id}-${runKey}`}
              projectId={activeProject.id}
              projectName={activeProject.name}
              forceReparse={analysisOptions.forceReparse}
              mode={analysisOptions.mode}
              attachJobId={attachJobId}
              onBack={backToProject}
              backLabel={backLabel(projectBackTarget(Boolean(activeProject.lastRunAt)))}
              onViewResult={() => {
                void reloadProjects();
                navigate(() => setView("details"));
              }}
              onEditIdea={() => navigate(() => setView("brief"))}
              onOpenSettings={openSettings}
              onComplete={() => {
                void reloadProjects();
                          }}
            />
          ) : view === "report" && reportTarget ? (
            <ReportViewer
              projectId={reportTarget.projectId}
              jobId={reportTarget.jobId}
              onBack={() => navigate(() => setView(reportReturn))}
              backLabel={backLabel(reportReturn)}
              projectName={activeProject.name}
            />
          ) : null}
        </div>
      </main>
      <Toaster />
      {pendingRun && (
        <DisclaimerDialog
          onCancel={() => setPendingRun(null)}
          onAccept={async () => {
            const run = pendingRun;
            await acceptDisclaimerFor(run.projectId);
            setPendingRun(null);
            beginRun(run.projectId, run.options, run.skipAutoConcept);
          }}
        />
      )}
    </div>
  );
};
