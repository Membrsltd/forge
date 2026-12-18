import React from "react";
import { Icon } from "../common/Icon";
import type { Project, ProjectSummary } from "../../App";
import type { ConnectionState } from "../../lib/connection";
import type { SettingsSection } from "../settings/Settings";
import type { RunEnd } from "./runs";

type SidebarProps = {
  projects: Project[];
  summaries: Record<string, ProjectSummary>;
  runningProjectIds: string[];
  /** How each idea's last run ended, while its check page is still open. */
  endedRuns?: Record<string, RunEnd>;
  loading: boolean;
  activeProjectId: string | null;
  view: string;
  connection: ConnectionState;
  onHome: () => void;
  onOpenProject: (project: Project) => void;
  onOpenSettings: (section?: SettingsSection) => void;
};

/** The page you are on inside an idea, in plain words, for the sidebar. */
const PAGE_NAME: Record<string, string> = {
  brief: "Idea brief",
  details: "Result",
  workshop: "Workshop",
  progress: "Check in progress",
  report: "Full report",
};

/** The connection status in plain words; the technical detail stays in the tooltip. */
const plainStatus = (label: string) => label.replace(/^API key needed$/, "Key needed");

export const Sidebar = ({
  projects,
  summaries,
  runningProjectIds,
  endedRuns = {},
  loading,
  activeProjectId,
  view,
  connection,
  onHome,
  onOpenProject,
  onOpenSettings,
}: SidebarProps) => {
  return (
    <aside className="sidebar" aria-label="App navigation">
      <button type="button" className="sidebar__brand" onClick={onHome} aria-label="Forge home">
        <span className="sidebar__logo" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m5 12.5 4.5 4.5L19 7" />
          </svg>
        </span>
        <span className="sidebar__name">Forge</span>
      </button>

      <button
        type="button"
        className={`btn btn--primary sidebar__new ${view === "home" ? "is-current" : ""}`}
        aria-current={view === "home" ? "page" : undefined}
        onClick={onHome}
      >
        <Icon name="plus" size={16} />
        New idea
      </button>

      <nav className="sidebar__projects" aria-label="Your ideas">
        <h2 className="sidebar__heading">Your ideas</h2>
        {loading ? (
          <p className="sidebar__empty">Loading…</p>
        ) : projects.length === 0 ? (
          <p className="sidebar__empty">Ideas you check will appear here.</p>
        ) : (
          <ul>
            {projects.map((project) => {
              const summary = summaries[project.id];
              const tone = summary?.verdict.tone ?? "pending";
              const running = runningProjectIds.includes(project.id);
              const active = activeProjectId === project.id;
              // On the check page, say whether the check is still going.
              const ended = view === "progress" && !running ? endedRuns[project.id] : undefined;
              const where = active
                ? ended === "finished"
                  ? "Check finished"
                  : ended === "stopped"
                    ? "Check stopped"
                    : PAGE_NAME[view]
                : undefined;
              return (
                <li key={project.id}>
                  <button
                    type="button"
                    className={`sidebar__project ${active ? "is-active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => onOpenProject(project)}
                  >
                    {running ? (
                      <span className="run__spinner" aria-hidden="true" />
                    ) : (
                      <span className={`dot dot--${tone}`} aria-hidden="true" />
                    )}
                    <span className="sidebar__project-text">
                      <span className="sidebar__project-name">{project.name}</span>
                      {where && <span className="sidebar__project-where">{where}</span>}
                    </span>
                    <span className="sidebar__project-meta">
                      {running ? "Analysing…" : summary ? summary.verdict.label : project.draftUpdatedAt ? "Draft" : "New"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <div className="sidebar__footer">
        <button
          type="button"
          className={`sidebar__status sidebar__status--${connection.kind} ${view === "setup" ? "is-active" : ""}`}
          aria-current={view === "setup" ? "page" : undefined}
          onClick={() => onOpenSettings("ai")}
          title={connection.detail}
        >
          <span className={`dot dot--${connection.kind === "ready" ? "go" : connection.kind === "demo" ? "hold" : "pending"}`} aria-hidden="true" />
          <span>
            <strong>{plainStatus(connection.label)}</strong>
            <small>AI connection</small>
          </span>
        </button>
        <button
          type="button"
          className={`sidebar__link ${view === "settings" ? "is-active" : ""}`}
          aria-current={view === "settings" ? "page" : undefined}
          onClick={() => onOpenSettings("ai")}
        >
          <Icon name="settings" size={16} />
          Settings
        </button>
      </div>
    </aside>
  );
};
