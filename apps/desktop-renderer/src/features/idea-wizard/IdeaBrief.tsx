import React, { useEffect, useRef, useState } from "react";
import { canAutosave, connectionNote, switchToDemo } from "./briefActions";
import { Icon } from "../common/Icon";
import { InfinityLoader } from "../common/InfinityLoader";
import { parseIdea } from "./parseIdea";
import { DraftState } from "./types";
import type { Project } from "../../App";
import type { ConnectionState } from "../../lib/connection";
import { DISCLAIMER_TEXT, acceptDisclaimerFor, hasAcknowledgedDisclaimer } from "../../lib/disclaimer";
import { deriveSummary, deriveTitle } from "../../lib/ideaText";
import type { SettingsSection } from "../settings/Settings";
import "../home/create-flow.css";

type IdeaBriefProps = {
  project: Project;
  connection: ConnectionState;
  onBack: () => void;
  onRenamed: (project: Project) => void;
  onStart: (options: { forceReparse: boolean }) => void;
  onUseDemo: () => Promise<void>;
  onOpenSettings: (section?: SettingsSection) => void;
  /**
   * Test seam: a draft to show straight away instead of loading one, so a
   * static render shows the form. The app never passes it.
   */
  initialDraft?: DraftState;
};

const emptyDraft: DraftState = {
  title: "",
  summary: "",
  description: "",
  constraints: "",
  assumptions: "",
  targetUsers: "",
  environment: "",
};

const MIN_IDEA_LENGTH = 30;

export const OPTIONAL_FIELDS: {
  field: keyof DraftState;
  label: string;
  hint: string;
  placeholder: string;
}[] = [
  {
    field: "targetUsers",
    label: "Who is it for?",
    hint: "The people who would use or buy it.",
    placeholder: "e.g. Who would use it, and who would pay for it",
  },
  {
    field: "environment",
    label: "Where will it be used?",
    hint: "Conditions it has to cope with.",
    placeholder: "e.g. Indoors or outdoors, heat and cold, damp, knocks",
  },
  {
    field: "constraints",
    label: "Limits it must meet",
    hint: "Cost, size, weight, battery life, materials, regulations, deadline.",
    placeholder: "e.g. A cost to make, a size or weight, how long it must last. One per line.",
  },
  {
    field: "assumptions",
    label: "What are you unsure about?",
    hint: "Anything you are assuming that could turn out to be wrong.",
    placeholder: "e.g. That a part is good enough, or that people will pay the price",
  },
];

const CHECKS = [
  ["Can it be built?", "Physics, components and manufacturing reality"],
  ["Does it already exist?", "Similar existing work, and what sets yours apart"],
  ["What could go wrong?", "The risks ranked by how much they matter"],
  ["What should you do first?", "A prototype plan, parts list and first tests"],
];

export const IdeaBrief = ({
  project,
  connection,
  onBack,
  onRenamed,
  onStart,
  onUseDemo,
  onOpenSettings,
  initialDraft,
}: IdeaBriefProps) => {
  const [draft, setDraft] = useState<DraftState>(initialDraft ?? emptyDraft);
  const [researchMode, setResearchMode] = useState<string>("browser");
  useEffect(() => {
    void (window.forge as any)
      ?.getConfig?.()
      .then((config: { researchMode?: string }) => setResearchMode(config?.researchMode ?? "browser"))
      .catch(() => undefined);
  }, []);
  const [loading, setLoading] = useState(!initialDraft);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(() => hasAcknowledgedDisclaimer());
  const [alreadyAcknowledged] = useState(() => hasAcknowledgedDisclaimer());
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (initialDraft) return;
    let cancelled = false;
    const load = async () => {
      try {
        const stored = await window.forge?.getDraft?.(project.id);
        if (cancelled) return;
        if (stored) {
          const next: DraftState = {
            title: stored.title || project.name,
            summary: stored.summary ?? "",
            description: stored.description ?? "",
            constraints: stored.constraints ?? "",
            assumptions: stored.assumptions ?? "",
            targetUsers: stored.targetUsers ?? "",
            environment: stored.environment ?? "",
          };
          setDraft(next);
          setDetailsOpen(
            Boolean(next.constraints || next.assumptions || next.targetUsers || next.environment)
          );
        } else {
          setDraft({ ...emptyDraft, title: project.name });
        }
      } catch {
        if (!cancelled) setLoadError("This idea could not be loaded. Go back and open it again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [project.id, project.name]);

  // Auto-save shortly after the last keystroke; there is no Save button to forget.
  useEffect(() => {
    if (
      !canAutosave({ loading, dirty: dirtyRef.current, loadFailed: Boolean(loadError), canSave: Boolean(window.forge?.saveDraft) })
    ) {
      return;
    }
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      window.forge
        ?.saveDraft(project.id, draft)
        .then(() => setSaveState("saved"))
        .catch(() => setSaveState("error"));
    }, 500);
    return () => window.clearTimeout(timer);
  }, [draft, loading, loadError, project.id]);

  const update =
    (field: keyof DraftState) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      dirtyRef.current = true;
      setError(null);
      setDraft((prev) => ({ ...prev, [field]: event.target.value }));
    };

  const description = draft.description.trim();
  const needsMore = description.length < MIN_IDEA_LENGTH;
  const isDemo = connection.kind === "demo";
  const filledOptional = OPTIONAL_FIELDS.filter(({ field }) => draft[field].trim()).length;

  const start = async () => {
    if (needsMore) {
      setError("Describe the idea in a couple of sentences first — what it is and what it should do.");
      descriptionRef.current?.focus();
      return;
    }
    if (!acknowledged) {
      setError("Tick the box to confirm you have read the notice, then start.");
      return;
    }
    const api = window.forge;
    if (!api?.saveDraft || !api.saveParsedIdea) {
      setError("Analysis isn't available in this version.");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const title = draft.title.trim() || deriveTitle(description);
      const finalDraft: DraftState = {
        ...draft,
        title,
        // Keep the summary in step with the description unless the user's
        // older, hand-written summary is still there.
        summary: deriveSummary(description),
      };
      await api.saveDraft(project.id, finalDraft);
      await api.saveParsedIdea(project.id, parseIdea(finalDraft));
      if (title !== project.name && api.renameProject) {
        onRenamed(await api.renameProject(project.id, title));
      }
      await acceptDisclaimerFor(project.id);
      // With a real AI connected, let it structure the idea rather than
      // relying on the simple offline parser.
      onStart({ forceReparse: connection.kind === "ready" });
    } catch {
      setError("The analysis could not be started. Your idea is saved — try again.");
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <div className="page-loading" role="status">
        <InfinityLoader label="Loading your idea" />
      </div>
    );
  }

  return (
    <div className="brief">
      <button type="button" className="back-link" onClick={onBack}>
        <Icon name="arrowLeft" size={16} />
        {project.lastRunAt ? "Back to result" : "All ideas"}
      </button>

      <header className="page-head">
        <div>
          <h1>Review your idea</h1>
          <p>Check the details, then start. You can change anything and run it again later.</p>
        </div>
        <span className={`save-state save-state--${saveState}`} role="status" aria-live="polite">
          {saveState === "saving" && "Saving…"}
          {saveState === "saved" && (
            <>
              <Icon name="check" size={14} /> Saved
            </>
          )}
          {saveState === "error" && "Could not save — check your disk space"}
        </span>
      </header>

      {loadError && (
        <p className="notice notice--bad" role="alert">
          <Icon name="alert" size={16} />
          {loadError}
        </p>
      )}

      <div className="brief__layout">
        <div className="brief__form">
          <section className="card">
            <div className="field">
              <label htmlFor="brief-title">Name</label>
              <input
                id="brief-title"
                type="text"
                value={draft.title}
                maxLength={90}
                onChange={update("title")}
                placeholder="A short name for this idea"
              />
            </div>
            <div className="field">
              <label htmlFor="brief-description">
                The idea <span className="field__required">Required</span>
              </label>
              <p className="field__hint" id="brief-description-hint">
                What it is, how it works, and what it should achieve. More detail gives a sharper answer.
              </p>
              <textarea
                id="brief-description"
                ref={descriptionRef}
                rows={7}
                value={draft.description}
                onChange={update("description")}
                aria-describedby="brief-description-hint"
                placeholder="Describe your idea in plain language."
              />
            </div>
          </section>

          <section className="card card--flush">
            <button
              type="button"
              className="disclosure"
              aria-expanded={detailsOpen}
              aria-controls="brief-details"
              onClick={() => setDetailsOpen((open) => !open)}
            >
              <Icon name={detailsOpen ? "chevronDown" : "chevronRight"} size={18} />
              <span>
                <strong>Add detail for a sharper result</strong>
                <small>
                  Optional{filledOptional > 0 ? ` · ${filledOptional} of ${OPTIONAL_FIELDS.length} filled in` : " · takes two minutes"}
                </small>
              </span>
            </button>
            {detailsOpen && (
              <div id="brief-details" className="disclosure__body">
                {OPTIONAL_FIELDS.map(({ field, label, hint, placeholder }) => (
                  <div className="field" key={field}>
                    <label htmlFor={`brief-${field}`}>{label}</label>
                    <p className="field__hint" id={`brief-${field}-hint`}>
                      {hint}
                    </p>
                    <textarea
                      id={`brief-${field}`}
                      rows={3}
                      value={draft[field]}
                      onChange={update(field)}
                      aria-describedby={`brief-${field}-hint`}
                      placeholder={placeholder}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="brief__start card" aria-labelledby="brief-start-title">
          <h2 id="brief-start-title">What you will get</h2>
          <ul className="check-list">
            {CHECKS.map(([title, detail]) => (
              <li key={title}>
                <Icon name="circleCheck" size={18} />
                <span>
                  <strong>{title}</strong>
                  <small>{detail}</small>
                </span>
              </li>
            ))}
          </ul>

          <p className="brief__time">
            {isDemo
              ? "Demo mode finishes in a few seconds and shows sample results."
              : "Usually takes 3–8 minutes. You can leave this screen while it runs."}
          </p>
          {connection.kind !== "none" && (
            <p className="create__next">
              Next: Forge checks it step by step while you watch, then shows the verdict.
            </p>
          )}

          {connection.kind === "none" ? (
            <div className="upgrade">
              <strong>Connect an AI to run this</strong>
              <p title={connectionNote(connection).title}>{connectionNote(connection).text}</p>
              <button type="button" className="btn btn--primary btn--block" onClick={() => onOpenSettings("ai")}>
                Connect an AI
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--block"
                disabled={demoBusy}
                onClick={async () => {
                  setDemoBusy(true);
                  setDemoError(null);
                  const problem = await switchToDemo(onUseDemo);
                  setDemoBusy(false);
                  setDemoError(problem);
                }}
              >
                {demoBusy ? "Switching…" : "Use demo mode instead"}
              </button>
              {demoError && (
                <p className="notice notice--bad" role="alert">
                  <Icon name="alert" size={16} />
                  {demoError}
                </p>
              )}
            </div>
          ) : (
            <>
              {alreadyAcknowledged ? (
                <p className="brief__notice">
                  <Icon name="shield" size={15} />
                  Decision support, not legal, patent or engineering advice.
                </p>
              ) : (
                <label className="consent">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(event) => {
                      setAcknowledged(event.target.checked);
                      setError(null);
                    }}
                  />
                  <span>
                    <strong>I understand this is decision support.</strong> {DISCLAIMER_TEXT}
                  </span>
                </label>
              )}
              {error ? (
                <p className="notice notice--bad" role="alert">
                  <Icon name="alert" size={16} />
                  {error}
                </p>
              ) : (
                needsMore && (
                  <p className="create__empty" role="status">
                    Add a couple of sentences about the idea to start: what it is and what it should do.
                  </p>
                )
              )}
              <button
                type="button"
                className="btn btn--primary btn--lg btn--block"
                onClick={() => void start()}
                disabled={starting}
              >
                {starting ? "Starting…" : project.lastRunAt ? "Run analysis again" : "Start analysis"}
                {!starting && <Icon name="arrowRight" size={16} />}
              </button>
              <p className="brief__using">
                {isDemo ? (
                  <>
                    Using demo mode ·{" "}
                    <button type="button" className="link" onClick={() => onOpenSettings("ai")}>
                      Connect an AI
                    </button>
                  </>
                ) : (
                  <>
                    Using {connection.label.replace(" connected", "")}
                  </>
                )}
              </p>
              {!isDemo && (
                <p className="brief__using">
                  {researchMode === "off"
                    ? "Online research is off, so nothing is looked up · "
                    : researchMode === "basic"
                      ? "Looks up Wikipedia and published research · "
                      : "Searches the web for what already exists, using short phrases, never your full idea · "}
                  <button type="button" className="link" onClick={() => onOpenSettings("ai")}>
                    Change
                  </button>
                </p>
              )}
            </>
          )}
        </aside>
      </div>
    </div>
  );
};
