import React, { useRef, useState } from "react";
import { Details } from "../common/Details";
import { Icon } from "../common/Icon";
import { useDialog } from "../common/useDialog";
import type { Project, ProjectSummary } from "../../App";
import type { ConnectionState } from "../../lib/connection";
import { deriveSummary, deriveTitle } from "../../lib/ideaText";
import { confidenceBand } from "../../lib/verdict";
import type { SettingsSection } from "../settings/Settings";
import "./create-flow.css";

type HomeProps = {
  projects: Project[];
  summaries: Record<string, ProjectSummary>;
  loading: boolean;
  error: string | null;
  connection: ConnectionState;
  onRetry: () => void;
  onCreate: (ideaText: string, title: string, summary: string) => Promise<void>;
  onDemo: () => Promise<void>;
  onOpen: (project: Project) => void;
  onDelete: (project: Project) => Promise<void>;
  onOpenSettings: (section?: SettingsSection) => void;
};

const MIN_IDEA_LENGTH = 30;

// Specific starting points beat a blank page. Each one is a full idea so the
// result a newcomer sees is representative.
const EXAMPLES: { label: string; text: string }[] = [
  {
    label: "Self-watering planter",
    text: "A self-watering planter for apartment herbs that uses a wicking reservoir and a small moisture sensor to tell you when to refill. It should cost under £25 to make, run for a year on one coin cell, and be made from recycled plastic.",
  },
  {
    label: "Bike indicator gloves",
    text: "Cycling gloves with built-in LED turn indicators that light up when the rider raises their arm to signal. They need to survive rain, last a week of commuting per charge, and be bright enough to see in daylight.",
  },
  {
    label: "Cold-chain sensor",
    text: "A reusable sensor puck that tracks temperature in medicine shipments and alerts small clinics before stock becomes unsafe. Target hardware cost under £45, seven days of battery without sunlight, and IP65 protection.",
  },
  {
    label: "Foldable kayak dock",
    text: "A foldable floating dock for kayaks that packs into a car boot and inflates in under five minutes, so paddlers can launch from steep or muddy banks without getting in the water.",
  },
];

/** Example chips shown straight away; the rest sit in "More examples". */
const SHOWN_EXAMPLES = 2;

// The tools behind "real engineering, science and cost tools", for the tooltip.
const TOOLS =
  "Tools used include molecular docking, circuit solvers, dimensional physics, Monte-Carlo economics, closed-form engineering and symbolic maths";

const formatWhen = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days < 1) return `Today, ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  if (days < 2) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return date.toLocaleDateString([], { dateStyle: "medium" });
};

const DeleteDialog = ({
  project,
  onCancel,
  onConfirm,
}: {
  project: Project;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useDialog<HTMLDivElement>(onCancel, !busy);
  return (
    <div className="modal" onMouseDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <div
        ref={ref}
        className="modal__panel"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-title"
        aria-describedby="delete-body"
      >
        <h2 id="delete-title">Delete “{project.name}”?</h2>
        <p id="delete-body">
          This permanently removes the idea, its analyses, reports and generated files from this computer. It cannot be
          undone.
        </p>
        {error && (
          <p className="notice notice--bad" role="alert">
            {error}
          </p>
        )}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" data-autofocus onClick={onCancel} disabled={busy}>
            Keep it
          </button>
          <button
            type="button"
            className="btn btn--danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm();
              } catch {
                setError("The idea could not be deleted. Try again.");
                setBusy(false);
              }
            }}
          >
            {busy ? "Deleting…" : "Delete permanently"}
          </button>
        </div>
      </div>
    </div>
  );
};

export const Home = ({
  projects,
  summaries,
  loading,
  error,
  connection,
  onRetry,
  onCreate,
  onDemo,
  onOpen,
  onDelete,
  onOpenSettings,
}: HomeProps) => {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);

  const trimmed = idea.trim();
  const tooShort = trimmed.length < MIN_IDEA_LENGTH;

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (tooShort) {
      setFormError(
        trimmed.length === 0
          ? "Describe your idea first — a couple of sentences is enough."
          : "Add a little more detail so the analysis has something to work with — what it is and what it should do."
      );
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      await onCreate(trimmed, deriveTitle(trimmed), deriveSummary(trimmed));
    } catch {
      setFormError("Your idea could not be saved. Nothing was lost — try again.");
      setBusy(false);
    }
  };

  const exampleChip = (example: { label: string; text: string }) => (
    <button
      key={example.label}
      type="button"
      className="chip"
      onClick={() => {
        setIdea(example.text);
        setFormError(null);
        inputRef.current?.focus();
      }}
    >
      {example.label}
    </button>
  );

  const runDemo = async () => {
    setDemoBusy(true);
    setFormError(null);
    try {
      await onDemo();
    } catch {
      setFormError("The sample could not be started. Try again.");
    } finally {
      setDemoBusy(false);
    }
  };

  const isFirstRun = !loading && projects.length === 0;

  return (
    <div className="home">
      <section className="home__hero" aria-labelledby="home-title">
        <h1 id="home-title">What do you want to invent?</h1>
        <p className="home__lede">
          Describe any idea in your own words — a drug, a gadget, a business, a piece of software, a bridge, a new
          material, anything. Forge checks it with{" "}
          <span className="create__tools" title={TOOLS} tabIndex={0}>
            real engineering, science and cost tools
          </span>{" "}
          and gives you a clear go, hold or no-go — with evidence, risks, and what to test first.
        </p>

        <form className="composer" onSubmit={submit} noValidate>
          <label htmlFor="idea-input" className="visually-hidden">
            Describe your idea
          </label>
          <textarea
            id="idea-input"
            ref={inputRef}
            value={idea}
            rows={5}
            autoFocus
            placeholder="e.g. A clip-on sensor that tells cyclists when their tyre pressure is low. It should cost under £20 and last a year on one battery."
            aria-describedby={formError ? "idea-error" : "idea-hint"}
            aria-invalid={formError ? true : undefined}
            onChange={(event) => {
              setIdea(event.target.value);
              if (formError) setFormError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                void submit();
              }
            }}
          />
          <div className="composer__bar">
            <span id="idea-hint" className="composer__hint">
              Say what it is, who it is for, and any limits such as cost or size.
            </span>
            <button type="submit" className="btn btn--primary btn--lg" disabled={busy}>
              {busy ? "Saving…" : "Check this idea"}
              {!busy && <Icon name="arrowRight" size={16} />}
            </button>
          </div>
        </form>
        {formError && (
          <p id="idea-error" className="notice notice--bad" role="alert">
            <Icon name="alert" size={16} />
            {formError}
          </p>
        )}
        <p className="create__next">
          Next: you review the details, then start the check. It usually takes 3–8 minutes.
        </p>

        <div className="home__examples">
          <span className="home__examples-label">Not sure what to write? Start from an example:</span>
          <div className="chips">{EXAMPLES.slice(0, SHOWN_EXAMPLES).map(exampleChip)}</div>
          <Details className="home__more-examples" label="More examples" hint="Two more ideas to start from">
            <div className="chips">{EXAMPLES.slice(SHOWN_EXAMPLES).map(exampleChip)}</div>
          </Details>
        </div>

        {isFirstRun && !error && (
          <div className="create__sample">
            <p>
              <strong>New here?</strong> Open a ready-made idea and watch it analysed with built-in sample results. It
              takes a few seconds and nothing is sent anywhere.
              {connection.kind === "ready" && " It turns on demo mode; switch back in Settings."}
              {connection.kind === "none" && " Forge stays in demo mode until you connect an AI."}
            </p>
            <button type="button" className="btn btn--ghost" onClick={() => void runDemo()} disabled={demoBusy}>
              <Icon name="play" size={15} />
              {demoBusy ? "Starting…" : "Try the sample project"}
            </button>
          </div>
        )}
      </section>

      {connection.kind === "none" && (
        <section className="callout" aria-label="AI connection">
          <Icon name="cpu" size={20} />
          <div>
            <strong>Connect an AI to analyse your own ideas</strong>
            <p>
              Forge uses your own AI account, so your ideas go only where you choose. It takes about a minute
              {isFirstRun ? "." : " — or try the sample project first."}
            </p>
          </div>
          <div className="callout__actions">
            <button type="button" className="btn btn--secondary" onClick={() => onOpenSettings("ai")}>
              Connect an AI
            </button>
            {!isFirstRun && (
              <button type="button" className="btn btn--ghost" onClick={() => void runDemo()} disabled={demoBusy}>
                {demoBusy ? "Starting…" : "Try the sample project"}
              </button>
            )}
          </div>
        </section>
      )}

      {connection.kind === "demo" && (
        <section className="callout callout--hold" aria-label="Demo mode">
          <Icon name="info" size={20} />
          <div>
            <strong>You are in demo mode</strong>
            <p>Results are built-in samples, not a real assessment of your idea. Connect an AI for real answers.</p>
          </div>
          <div className="callout__actions">
            <button type="button" className="btn btn--secondary" onClick={() => onOpenSettings("ai")}>
              Connect an AI
            </button>
          </div>
        </section>
      )}

      {isFirstRun && !error && (
        <section className="home__how" aria-labelledby="how-title">
          <h2 id="how-title">How it works</h2>
          <ol>
            <li>
              <span className="home__how-step">1</span>
              <div>
                <strong>Describe it</strong>
                <p>Plain language is fine. Add limits like cost, size or battery life if you know them.</p>
              </div>
            </li>
            <li>
              <span className="home__how-step">2</span>
              <div>
                <strong>We investigate</strong>
                <p>Technical feasibility, similar existing work, cost and build complexity.</p>
              </div>
            </li>
            <li>
              <span className="home__how-step">3</span>
              <div>
                <strong>You decide</strong>
                <p>A verdict with the reasoning behind it, the biggest risks, and a first prototype plan.</p>
              </div>
            </li>
          </ol>
        </section>
      )}

      {error && (
        <p className="notice notice--bad" role="alert">
          <Icon name="alert" size={16} />
          {error}
          <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
            Try again
          </button>
        </p>
      )}

      {loading && projects.length === 0 && (
        <p className="create__loading" role="status">
          Loading your ideas…
        </p>
      )}

      {isFirstRun && !error && (
        <section className="home__projects" aria-labelledby="projects-title">
          <header className="section-head">
            <h2 id="projects-title">Your ideas</h2>
          </header>
          <p className="create__empty">
            No ideas yet. Describe one above, or try the sample project to see what a result looks like.
          </p>
        </section>
      )}

      {projects.length > 0 && (
        <section className="home__projects" aria-labelledby="projects-title">
          <header className="section-head">
            <h2 id="projects-title">Your ideas</h2>
            <span className="section-head__meta">
              {projects.length} {projects.length === 1 ? "idea" : "ideas"}
            </span>
          </header>
          <ul className="idea-list">
            {projects.map((project) => {
              const summary = summaries[project.id];
              const band = confidenceBand(summary?.confidence);
              return (
                <li key={project.id} className="idea-card">
                  <button type="button" className="idea-card__main" onClick={() => onOpen(project)}>
                    <span className="idea-card__top">
                      <span className="idea-card__name">{project.name}</span>
                      {summary ? (
                        <span className={`verdict-chip verdict-chip--${summary.verdict.tone}`}>
                          <Icon
                            name={
                              summary.verdict.tone === "go"
                                ? "circleCheck"
                                : summary.verdict.tone === "hold"
                                  ? "pause"
                                  : "stop"
                            }
                            size={14}
                          />
                          {summary.verdict.label}
                          {typeof summary.score === "number" && (
                            <span className="verdict-chip__score">{summary.score}/100</span>
                          )}
                        </span>
                      ) : (
                        <span className="verdict-chip verdict-chip--pending">
                          {project.draftUpdatedAt ? "Ready to analyse" : "Draft"}
                        </span>
                      )}
                    </span>
                    <span className="idea-card__body">
                      {summary
                        ? summary.nextStep
                          ? `Next: ${summary.nextStep}`
                          : summary.verdict.meaning
                        : "Not analysed yet. Open it to review the details and start."}
                    </span>
                    <span className="idea-card__meta">
                      {formatWhen(project.lastRunAt ?? project.updatedAt)}
                      {summary && typeof summary.evidenceCount === "number" && (
                        <> · {summary.evidenceCount} {summary.evidenceCount === 1 ? "source" : "sources"}</>
                      )}
                      {band && <> · {band}</>}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-button idea-card__delete"
                    onClick={() => setProjectToDelete(project)}
                    aria-label={`Delete ${project.name}`}
                    title="Delete"
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <p className="home__privacy">
        <Icon name="lock" size={14} />
        Your ideas are stored on this computer. They are sent only to the AI account you connect.
      </p>

      {projectToDelete && (
        <DeleteDialog
          project={projectToDelete}
          onCancel={() => setProjectToDelete(null)}
          onConfirm={async () => {
            await onDelete(projectToDelete);
            setProjectToDelete(null);
          }}
        />
      )}
    </div>
  );
};
