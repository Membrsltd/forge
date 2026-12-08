import React from "react";
import { Icon } from "../common/Icon";
import type { Project, ProjectSummary } from "../../App";
import type { ConnectionState } from "../../lib/connection";
import { LicenseStatus, freeAnalysesLeft, tierLabel } from "../../lib/license";
import type { SettingsSection } from "../settings/Settings";

type SidebarProps = {
  projects: Project[];
  summaries: Record<string, ProjectSummary>;
  runningProjectIds: string[];
  loading: boolean;
  activeProjectId: string | null;
  view: string;
  connection: ConnectionState;
  license: LicenseStatus | null;
  onHome: () => void;
  onOpenProject: (project: Project) => void;
  onOpenSettings: (section?: SettingsSection) => void;
};

export const Sidebar = ({
  projects,
  summaries,
  runningProjectIds,
  loading,
  activeProjectId,
  view,
  connection,
  license,
  onHome,
  onOpenProject,
  onOpenSettings,
}: SidebarProps) => {
  return (
    <aside className="sidebar" aria-label="App navigation">
      <button type="button" className="sidebar__brand" onClick={onHome} aria-label="FeasibilityAI home">
        <span className="sidebar__logo" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m5 12.5 4.5 4.5L19 7" />
          </svg>
        </span>
        <span className="sidebar__name">FeasibilityAI</span>
      </button>

      <button
        type="button"
        className={`btn btn--primary sidebar__new ${view === "home" ? "is-current" : ""}`}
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
              return (
                <li key={project.id}>
                  <button
                    type="button"
                    className={`sidebar__project ${activeProjectId === project.id ? "is-active" : ""}`}
                    aria-current={activeProjectId === project.id ? "page" : undefined}
                    onClick={() => onOpenProject(project)}
                  >
                    {running ? (
                      <span className="run__spinner" aria-hidden="true" />
                    ) : (
                      <span className={`dot dot--${tone}`} aria-hidden="true" />
                    )}
                    <span className="sidebar__project-name">{project.name}</span>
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
          className={`sidebar__status sidebar__status--${connection.kind}`}
          onClick={() => onOpenSettings("ai")}
          title={connection.detail}
        >
          <span className={`dot dot--${connection.kind === "ready" ? "go" : connection.kind === "demo" ? "hold" : "pending"}`} aria-hidden="true" />
          <span>
            <strong>{connection.label}</strong>
            <small>AI connection</small>
          </span>
        </button>
        {license && (
          <button type="button" className="sidebar__status" onClick={() => onOpenSettings("licence")}>
            <Icon name="key" size={16} />
            <span>
              <strong>{license.tier === "free" ? "Free plan" : `${tierLabel(license.tier)} licence`}</strong>
              <small>
                {license.tier === "free"
                  ? `${freeAnalysesLeft(license)} of ${license.freeAnalysesLimit} analyses left`
                  : license.name ?? "Active"}
              </small>
            </span>
          </button>
        )}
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
