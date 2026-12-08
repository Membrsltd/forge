import React, { useCallback, useEffect, useState } from "react";
import { Icon } from "../common/Icon";
import { InfinityLoader } from "../common/InfinityLoader";
import type { Project } from "../../App";
import { confidenceBand, resolveVerdict } from "../../lib/verdict";

type ProjectResultProps = {
  project: Project;
  onBack: () => void;
  onEditIdea: () => void;
  onRunAgain: () => void;
  onRunScenarios: () => void;
  onOpenReport: (target: { projectId: string; jobId?: string }) => void;
  onOpenWorkshop: () => void;
  onOpenSettings: () => void;
};

type Scorecard = {
  overall: number;
  technicalPlausibility: number;
  noveltyRisk: number;
  complexity: number;
  costRealism: number;
  assumptionImpact: number;
  rationale?: Record<string, string>;
};

type ResultPayload = {
  generatedAt: string;
  summary: string;
  analysisMode?: "ai" | "demo" | "offline";
  decision?: { verdict?: string; confidence?: number; rationale?: string; note?: string; nextSteps?: string[] };
  scorecard: Scorecard;
  technical?: {
    feasibilityScore: number;
    trlLevel: number;
    keySubproblems: string[];
    engineeringRisks: string[];
    rationale: string;
  };
  novelty?: {
    noveltyScore: number;
    ftoStatus: "clear" | "caution" | "blocked";
    differentiators: string[];
    conflictsFound: { title: string; overlapLevel: "low" | "medium" | "high"; note: string }[];
    rationale: string;
  };
  assumptions: string[];
  risks: string[];
  evidence: { count: number; highlights: { id: string; title: string; snippet: string; url?: string; score: number }[] };
  prototypePlan: string[];
  simulation?: { summary?: string; confidence?: number; engineLabel?: string; findings?: string[]; recommendedPath?: string };
};

type Report = { id: string; projectId: string; jobId: string; createdAt: string; payload: ResultPayload };

// Every dimension is scored so that higher is better. The labels say what the
// number means in plain words rather than using the internal field names.
const DIMENSIONS: { key: keyof Omit<Scorecard, "overall" | "rationale">; label: string; question: string }[] = [
  { key: "technicalPlausibility", label: "Buildable", question: "Can it be engineered with known methods?" },
  { key: "noveltyRisk", label: "Original", question: "How different is it from what already exists?" },
  { key: "complexity", label: "Simple to build", question: "How manageable is the build?" },
  { key: "costRealism", label: "Cost realistic", question: "Do the cost targets hold up?" },
  { key: "assumptionImpact", label: "Resilient", question: "Does it survive if an assumption is wrong?" },
];

const TRL_MEANING: Record<number, string> = {
  1: "basic principles observed",
  2: "concept formulated",
  3: "proof of concept",
  4: "validated in a lab",
  5: "validated in a relevant environment",
  6: "demonstrated in a relevant environment",
  7: "prototype demonstrated in real use",
  8: "complete and qualified",
  9: "proven in operation",
};

const band = (value: number) => (value >= 75 ? "strong" : value >= 55 ? "fair" : "weak");
const bandLabel = (value: number) => (value >= 75 ? "Strong" : value >= 55 ? "Fair" : "Weak");

const formatDate = (value: string) =>
  new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

const safeUrl = (value?: string) => (value && /^https?:\/\//i.test(value) ? value : undefined);

export const ProjectResult = ({
  project,
  onBack,
  onEditIdea,
  onRunAgain,
  onRunScenarios,
  onOpenReport,
  onOpenWorkshop,
  onOpenSettings,
}: ProjectResultProps) => {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<{ tone: "good" | "bad"; text: string; filePath?: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const latest = await window.feasibility?.getLatestReport?.(project.id);
      setReport((latest as unknown as Report) ?? null);
    } catch {
      setError("The result could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    void load();
  }, [load, project.lastRunAt]);

  const exportPdf = async () => {
    if (!report || !window.feasibility?.exportJobPdf) return;
    setExporting(true);
    setExportNote(null);
    try {
      const filePath = await window.feasibility.exportJobPdf(report.jobId);
      setExportNote({ tone: "good", text: filePath ? `PDF saved to ${filePath}` : "PDF saved.", filePath: filePath || undefined });
    } catch (error) {
      // The browser version has no PDF engine; only the desktop app can print one.
      const raw = error instanceof Error ? error.message : String(error ?? "");
      setExportNote({
        tone: "bad",
        text: /printToPDF|not a function|not available/i.test(raw)
          ? "PDF export needs the desktop app. In the browser version, open the full report and print it instead."
          : "The PDF could not be created. Try again.",
      });
    } finally {
      setExporting(false);
    }
  };

  if (loading) {
    return (
      <div className="page-loading" role="status">
        <InfinityLoader label="Loading result" />
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="result">
        <button type="button" className="back-link" onClick={onBack}>
          <Icon name="arrowLeft" size={16} />
          All ideas
        </button>
        <header className="page-head">
          <div>
            <h1>{project.name}</h1>
            <p>
              {error ??
                (project.lastRunAt
                  ? "The last analysis did not finish, so there is no result yet."
                  : "This idea has not been analysed yet.")}
            </p>
          </div>
        </header>
        <div className="callout">
          <Icon name="info" size={20} />
          <div>
            <strong>{error ? "Try loading it again" : "Review the idea and start an analysis"}</strong>
            <p>{error ? "If this keeps happening, restart the app." : "It usually takes a few minutes."}</p>
          </div>
          <div className="callout__actions">
            {error ? (
              <button type="button" className="btn btn--secondary" onClick={() => void load()}>
                Try again
              </button>
            ) : (
              <button type="button" className="btn btn--primary" onClick={onEditIdea}>
                Review idea
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const payload = report.payload;
  const score = payload.scorecard?.overall;
  const verdict = resolveVerdict(payload.decision?.verdict, score);
  const confidence = confidenceBand(payload.decision?.confidence);
  const rationale = payload.scorecard?.rationale ?? {};
  const mode = payload.analysisMode;
  const sources = payload.evidence?.highlights ?? [];
  const sourceCount = payload.evidence?.count ?? 0;
  const nextSteps = (payload.decision?.nextSteps?.length ? payload.decision.nextSteps : payload.prototypePlan) ?? [];
  const risks = payload.risks ?? [];
  const weakest = [...DIMENSIONS]
    .map((dimension) => ({ ...dimension, value: payload.scorecard?.[dimension.key] ?? 0 }))
    .sort((left, right) => left.value - right.value)[0];
  const why =
    rationale.overall?.trim() ||
    payload.technical?.rationale ||
    `The weakest area is “${weakest.label.toLowerCase()}” at ${weakest.value}/100.`;
  const verdictIcon = verdict.tone === "go" ? "circleCheck" : verdict.tone === "hold" ? "pause" : "stop";

  return (
    <div className="result">
      <button type="button" className="back-link" onClick={onBack}>
        <Icon name="arrowLeft" size={16} />
        All ideas
      </button>

      <header className="page-head">
        <div>
          <h1>{project.name}</h1>
          <p>
            Analysed {formatDate(payload.generatedAt ?? report.createdAt)}
            {mode === "ai" && " · AI analysis"}
          </p>
        </div>
        <div className="result__actions">
          <button type="button" className="btn btn--secondary" onClick={() => void exportPdf()} disabled={exporting}>
            <Icon name="file" size={16} />
            {exporting ? "Creating PDF…" : "Export PDF"}
          </button>
          <button type="button" className="btn btn--ghost" onClick={onEditIdea}>
            <Icon name="edit" size={16} />
            Edit and re-run
          </button>
        </div>
      </header>

      {exportNote && (
        <p className={`notice notice--${exportNote.tone}`} role={exportNote.tone === "bad" ? "alert" : "status"}>
          <Icon name={exportNote.tone === "bad" ? "alert" : "circleCheck"} size={16} />
          <span className="notice__text">{exportNote.text}</span>
          {exportNote.filePath && window.feasibility?.showExport && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void window.feasibility?.showExport?.(exportNote.filePath as string)}
            >
              Show in folder
            </button>
          )}
        </p>
      )}

      {mode === "demo" && (
        <div className="callout callout--hold">
          <Icon name="info" size={20} />
          <div>
            <strong>This is a sample result from demo mode</strong>
            <p>The numbers and findings below are built-in examples, not an assessment of this idea.</p>
          </div>
          <div className="callout__actions">
            <button type="button" className="btn btn--secondary" onClick={onOpenSettings}>
              Connect an AI for a real result
            </button>
          </div>
        </div>
      )}
      {mode === "offline" && (
        <div className="callout callout--hold">
          <Icon name="alert" size={20} />
          <div>
            <strong>No AI was connected for this run</strong>
            <p>Scores were estimated from a simple formula, so treat them as a rough placeholder.</p>
          </div>
          <div className="callout__actions">
            <button type="button" className="btn btn--secondary" onClick={onOpenSettings}>
              Connect an AI
            </button>
          </div>
        </div>
      )}

      <section className={`verdict verdict--${verdict.tone}`} aria-labelledby="verdict-title">
        <div className="verdict__main">
          <span className={`verdict-chip verdict-chip--${verdict.tone} verdict-chip--lg`}>
            <Icon name={verdictIcon} size={18} />
            {verdict.label}
          </span>
          <h2 id="verdict-title">{verdict.meaning}</h2>
          <p className="verdict__why">{why}</p>
          {payload.decision?.note && <p className="verdict__note">{payload.decision.note}</p>}
          <p className="verdict__meta">
            {confidence && <span>{confidence}</span>}
            <span>
              {mode === "demo"
                ? "Sample sources only"
                : sourceCount > 0
                  ? `${sourceCount} external ${sourceCount === 1 ? "source" : "sources"} checked`
                  : "No external sources checked"}
            </span>
            {mode !== "demo" && sourceCount === 0 && (
              <button type="button" className="link-button" onClick={onOpenSettings}>
                Turn on online research
              </button>
            )}
          </p>
        </div>
        <div className="verdict__score" aria-label={`Overall score ${score ?? "unknown"} out of 100`}>
          <strong>{typeof score === "number" ? score : "–"}</strong>
          <span>out of 100</span>
          <small>Go from 78 · Hold from 55</small>
        </div>
      </section>

      {nextSteps.length > 0 && (
        <section className="card result__next" aria-labelledby="next-title">
          <h2 id="next-title">What to do next</h2>
          <ol className="numbered">
            {nextSteps.slice(0, 4).map((step, index) => (
              <li key={`${step}-${index}`}>{step}</li>
            ))}
          </ol>
        </section>
      )}

      <div className="result__grid">
        <section className="card" aria-labelledby="scores-title">
          <h2 id="scores-title">How it scored</h2>
          <p className="card__lede">Higher is better on every line.</p>
          <ul className="scores">
            {DIMENSIONS.map((dimension) => {
              const value = payload.scorecard?.[dimension.key] ?? 0;
              const note = rationale[dimension.key]?.trim();
              return (
                <li key={dimension.key} className={`score score--${band(value)}`}>
                  <div className="score__head">
                    <strong>{dimension.label}</strong>
                    <span className="score__value">
                      {value}
                      <small>/100 · {bandLabel(value)}</small>
                    </span>
                  </div>
                  <div className="score__track" aria-hidden="true">
                    <span style={{ width: `${Math.max(2, Math.min(100, value))}%` }} />
                  </div>
                  <p>{note || dimension.question}</p>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card" aria-labelledby="risks-title">
          <h2 id="risks-title">Biggest risks</h2>
          {risks.length === 0 ? (
            <p className="card__empty">No specific risks were flagged. That usually means the idea needs more detail, not that it is risk-free.</p>
          ) : (
            <ul className="risk-list">
              {risks.slice(0, 6).map((risk, index) => (
                <li key={`${risk}-${index}`}>
                  <Icon name="alert" size={16} />
                  <span>{risk}</span>
                </li>
              ))}
            </ul>
          )}
          {payload.technical && payload.technical.keySubproblems.length > 0 && (
            <>
              <h3>Hardest problems to solve first</h3>
              <ul className="plain-list">
                {payload.technical.keySubproblems.slice(0, 5).map((item, index) => (
                  <li key={`${item}-${index}`}>{item}</li>
                ))}
              </ul>
            </>
          )}
          {payload.assumptions.length > 0 && (
            <>
              <h3>Assumptions this depends on</h3>
              <ul className="plain-list">
                {payload.assumptions.slice(0, 5).map((item, index) => (
                  <li key={`${item}-${index}`}>{item}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      <div className="result__grid">
        {payload.technical && (
          <section className="card" aria-labelledby="technical-title">
            <h2 id="technical-title">Can it be built?</h2>
            <p>{payload.technical.rationale || "No written assessment was returned."}</p>
            <dl className="facts facts--stacked">
              <dt>Technology readiness</dt>
              <dd>
                Level {payload.technical.trlLevel} of 9
                {TRL_MEANING[payload.technical.trlLevel] ? ` — ${TRL_MEANING[payload.technical.trlLevel]}` : ""}
              </dd>
            </dl>
          </section>
        )}

        <section className="card" aria-labelledby="novelty-title">
          <h2 id="novelty-title">Does it already exist?</h2>
          {payload.novelty?.rationale ? <p>{payload.novelty.rationale}</p> : null}
          {sourceCount === 0 && (
            <p className="notice">
              <Icon name="info" size={16} />
              <span>
                No patent or product database was searched for this run, so this view comes from the AI’s general
                knowledge only. Add a patent search service in the workshop’s advanced settings to check real sources.
              </span>
            </p>
          )}
          {payload.novelty && payload.novelty.differentiators.length > 0 && (
            <>
              <h3>What sets it apart</h3>
              <ul className="plain-list">
                {payload.novelty.differentiators.slice(0, 5).map((item, index) => (
                  <li key={`${item}-${index}`}>{item}</li>
                ))}
              </ul>
            </>
          )}
          {payload.novelty && payload.novelty.conflictsFound.length > 0 && (
            <>
              <h3>Closest existing work</h3>
              <ul className="overlap-list">
                {payload.novelty.conflictsFound.slice(0, 5).map((item, index) => (
                  <li key={`${item.title}-${index}`}>
                    <span className={`badge badge--overlap-${item.overlapLevel}`}>
                      {item.overlapLevel === "high" ? "High" : item.overlapLevel === "medium" ? "Medium" : "Low"} overlap
                    </span>
                    <strong>{item.title}</strong>
                    {item.note && <p>{item.note}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {sources.length > 0 && (
            <>
              <h3>Sources found</h3>
              <ul className="source-list">
                {sources.map((source) => {
                  const url = safeUrl(source.url);
                  return (
                    <li key={source.id}>
                      {url ? (
                        <a href={url} target="_blank" rel="noreferrer">
                          {source.title} <Icon name="external" size={13} />
                        </a>
                      ) : (
                        <strong>{source.title}</strong>
                      )}
                      <p>{source.snippet}</p>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <p className="card__fine">
            This is not a patentability or freedom-to-operate opinion. Ask a patent attorney before you file or launch.
          </p>
        </section>
      </div>

      <section className="result__more" aria-labelledby="more-title">
        <h2 id="more-title">Go deeper</h2>
        <div className="result__tiles">
          <button type="button" className="tile" onClick={() => onOpenReport({ projectId: project.id, jobId: report.jobId })}>
            <Icon name="file" size={20} />
            <span>
              <strong>Full report</strong>
              <small>Every section, with evidence, scenarios and export options</small>
            </span>
            <Icon name="chevronRight" size={18} />
          </button>
          <button type="button" className="tile" onClick={onOpenWorkshop}>
            <Icon name="cpu" size={20} />
            <span>
              <strong>Prototype workshop</strong>
              <small>Build plan, parts list, concept images, 3D model and advanced settings</small>
            </span>
            <Icon name="chevronRight" size={18} />
          </button>
          <button type="button" className="tile" onClick={onRunScenarios}>
            <Icon name="spark" size={20} />
            <span>
              <strong>Explore scenarios</strong>
              <small>AI-assisted what-if checks on the design{payload.simulation?.engineLabel && !/^(disabled|not run)$/i.test(payload.simulation.engineLabel)
                  ? ` · last run with ${payload.simulation.engineLabel}`
                  : " · not run yet"}</small>
            </span>
            <Icon name="chevronRight" size={18} />
          </button>
          <button type="button" className="tile" onClick={onRunAgain}>
            <Icon name="play" size={20} />
            <span>
              <strong>Run the analysis again</strong>
              <small>Same idea, fresh run — useful after changing your AI connection</small>
            </span>
            <Icon name="chevronRight" size={18} />
          </button>
        </div>
      </section>

      <p className="result__disclaimer">
        <Icon name="shield" size={14} />
        Decision support, not legal, patent, safety or engineering certification advice. Verify important findings before
        you spend money or file anything.
      </p>
    </div>
  );
};
