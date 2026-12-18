import React, { useCallback, useEffect, useState } from "react";
import { CandidateTree, BuildRouteView } from "./CandidateTree.js";
import { PRINT_LABEL, printPage } from "../common/print";
import { isWebMode } from "../../web-helpers";
import { runFinishedAt } from "../../lib/reports";
import { Icon } from "../common/Icon";
import { InfinityLoader } from "../common/InfinityLoader";
import { Details } from "../common/Details";
import { SummaryCard, type SummaryFact } from "../common/SummaryCard";
import "./project-result.css";
import type { Project } from "../../App";
import { confidenceBand, resolveVerdict, verdictFromScore } from "../../lib/verdict";
import { takeaway, takeawayReason } from "../../lib/text";
import { exportReportData } from "../report/reportData";

type ProjectResultProps = {
  project: Project;
  onBack: () => void;
  onEditIdea: () => void;
  onRunAgain: () => void;
  onRunScenarios: () => void;
  onOpenReport: (target: { projectId: string; jobId?: string }) => void;
  onOpenWorkshop: () => void;
  onOpenSettings: () => void;
  /** Opens the Simulator Lab; offered on Hold and No-go verdicts only. */
  /** The job whose result the lab works from. */
  onOpenSimulatorLab?: (jobId: string) => void;
  /** A saved result to show instead of loading one: for previews and tests. */
  initialReport?: ResultReport;
  /** When the run behind initialReport finished: for previews and tests. */
  initialRunEndedAt?: string | null;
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

/** A score worked out from the run's measurements, itemised so it can be checked. */
type ComputedScoreValue = {
  value: number | null;
  components: { label: string; points: number; outOf: number; basis: string; policy?: boolean }[];
  unmeasured?: string;
};

type ResultPayload = {
  generatedAt: string;
  summary: string;
  analysisMode?: "ai" | "demo" | "offline";
  decision?: { verdict?: string; confidence?: number; rationale?: string; note?: string; nextSteps?: string[] };
  scorecard: Scorecard;
  computedScore?: {
    buildability: ComputedScoreValue;
    originality: ComputedScoreValue;
    confidence: ComputedScoreValue;
  };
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
export type ResultReport = Report;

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

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const safeUrl = (value?: string) => (value && /^https?:\/\//i.test(value) ? value : undefined);

const formatPercent = (value: number) => `${value >= 99.95 ? 100 : value < 10 ? value.toFixed(1) : Math.round(value)}%`;
const formatNumber = (value: number) =>
  !Number.isFinite(value)
    ? "not calculable"
    : Math.abs(value) >= 10000 || (Math.abs(value) < 0.01 && value !== 0)
      ? value.toExponential(2)
      : value.toLocaleString("en-GB", { maximumSignificantDigits: 4 });

export const ProjectResult = ({
  project,
  onBack,
  onEditIdea,
  onRunAgain,
  onRunScenarios,
  onOpenReport,
  onOpenWorkshop,
  onOpenSimulatorLab,
  onOpenSettings,
  initialReport,
  initialRunEndedAt,
}: ProjectResultProps) => {
  const [report, setReport] = useState<Report | null>(initialReport ?? null);
  // When the run finished: later workshop actions save newer reports, which
  // must not move "Analysed" (UX-19).
  const [runEndedAt, setRunEndedAt] = useState<string | null>(initialRunEndedAt ?? null);
  const [loading, setLoading] = useState(!initialReport);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<{ tone: "good" | "bad"; text: string; filePath?: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const latest = await window.forge?.getLatestReport?.(project.id);
      setReport((latest as unknown as Report) ?? null);
      const job = latest?.jobId ? await window.forge?.getJob?.(latest.jobId).catch(() => null) : null;
      setRunEndedAt(job?.endedAt ?? null);
    } catch {
      setError("The result could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [project.id]);

  useEffect(() => {
    if (initialReport) return;
    void load();
  }, [load, project.lastRunAt, initialReport]);

  const exportPdf = async () => {
    if (!report || !window.forge?.exportJobPdf) return;
    setExporting(true);
    setExportNote(null);
    try {
      const filePath = await window.forge.exportJobPdf(report.jobId);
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
  const tests = (payload as any).numericalTests as
    | {
        title: string;
        trials: number;
        allPassRate: number;
        sample?: boolean;
        requirements: {
          label: string;
          op: ">=" | "<=";
          target: number;
          unit?: string;
          passRate: number;
          p5: number;
          median: number;
          p95: number;
          mainDriver?: { label: string };
          drivers?: { label: string; influence: number }[];
        }[];
        inputs: { name: string; label: string; unit?: string; low: number; likely: number; high: number; basis?: string }[];
        outputs: { name: string; label: string; unit?: string; formula: string }[];
        diagnosis?: {
          kind: "reachable" | "over_constrained" | "mechanism_fails";
          allPassBase: number;
          allPassCeiling: number;
          blocking: { label: string; target: number; op: ">=" | "<="; bestCase: number; shortBy: number }[];
          retarget?: { label: string; from: number; op: ">=" | "<="; to: number }[];
          verdict: string;
        };
        levers?: {
          label: string;
          unit?: string;
          likely: number;
          movedTo: number;
          allPassBefore: number;
          allPassAfter: number;
          gain: number;
        }[];
      }
    | undefined;
  const labs = (payload as any).labResults as any;
  // The payload as a whole is still untyped, but the explorer's part of it is
  // declared in global.d.ts, so these fields are checked at build time.
  const explorer = labs?.explorer as ForgeExplorerReport | undefined;
  const compounds = (payload as any).compoundChecks as
    | {
        name: string;
        formula?: string;
        molecularWeight?: number;
        logP?: number;
        hBondDonors?: number;
        hBondAcceptors?: number;
        polarSurfaceArea?: number;
        oralRuleBreaks?: string[];
        hazards?: string[];
        url?: string;
      }[]
    | undefined;
  const review = (payload as any).criticalReview as
    | {
        reviewers: string[];
        objections: { claim: string; severity: "fatal" | "serious" | "minor"; ruling: string; stands: boolean }[];
        adjustments: Record<string, number>;
        conclusion: string;
        decisiveTests: string[];
      }
    | undefined;
  const score = payload.scorecard?.overall;
  const verdict = resolveVerdict(payload.decision?.verdict, score);
  const confidence = confidenceBand(payload.decision?.confidence);
  const rationale = payload.scorecard?.rationale ?? {};
  const mode = payload.analysisMode;
  const web = isWebMode();
  const sources = payload.evidence?.highlights ?? [];
  const sourceCount = payload.evidence?.count ?? 0;
  // When the critical review left objections standing, the next step is to settle them, not to start building.
  const settleFirst = payload.decision?.verdict !== "Go" && (review?.decisiveTests?.length ?? 0) > 0;
  const nextSteps =
    (settleFirst
      ? review!.decisiveTests
      : payload.decision?.nextSteps?.length
        ? payload.decision.nextSteps
        : payload.prototypePlan) ?? [];
  const risks = payload.risks ?? [];
  const weakest = [...DIMENSIONS]
    .map((dimension) => ({ ...dimension, value: payload.scorecard?.[dimension.key] ?? 0 }))
    .sort((left, right) => left.value - right.value)[0];
  // Picked in the same order as the report's, so the two pages agree.
  const why = takeawayReason(payload);
  // The Simulator Lab looks for a way past a Hold or a No-go; a Go has nothing to get past.
  const simulatorLabButton =
    onOpenSimulatorLab && (verdict.tone === "hold" || verdict.tone === "nogo") ? (
      <button
        type="button"
        className="btn btn--secondary"
        aria-label={`Open the Simulator Lab to look for a way past this ${verdict.label} for ${project.name}`}
        onClick={() => onOpenSimulatorLab(report.jobId)}
      >
        Open the Simulator Lab
      </button>
    ) : null;
  const verdictIcon = verdict.tone === "go" ? "circleCheck" : verdict.tone === "hold" ? "pause" : "stop";
  const diagnosisHead = tests?.diagnosis
    ? tests.diagnosis.kind === "reachable"
      ? "These targets are reachable"
      : tests.diagnosis.kind === "over_constrained"
        ? "The design works; the targets are too tight"
        : "The mechanism does not reach the target"
    : undefined;
  const closeMatches = payload.novelty?.conflictsFound ?? [];
  const closestOverlap = (["high", "medium", "low"] as const).find((level) =>
    closeMatches.some((item) => item.overlapLevel === level),
  );
  const assumedTargets = (tests?.requirements ?? []).filter((requirement: any) => requirement.targetStated === false);
  const toolsRan = labs?.ran ? Object.values(labs.ran).filter(Boolean).length : 0;
  const keyFacts: SummaryFact[] = [
    {
      label: "Overall score",
      value: typeof score === "number" ? `${score}/100` : "–",
      note: "Go from 78 · Hold from 55",
    },
    ...(tests && tests.requirements.length > 0
      ? [
          {
            label: "Targets met together",
            value: formatPercent(tests.allPassRate),
            note: `of ${tests.trials.toLocaleString("en-GB")} trials`,
          },
        ]
      : []),
    {
      label: "Sources checked",
      value: mode === "demo" ? "Samples only" : String(sourceCount),
      note:
        mode !== "demo" && sourceCount === 0 ? (
          <button type="button" className="link-button" onClick={onOpenSettings}>
            Turn on online research
          </button>
        ) : undefined,
    },
    // Its own fact, as the old verdict panel showed it: tucked under sources it
    // read as a note about them, and vanished when none were checked.
    ...(confidence ? [{ label: "Confidence", value: confidence }] : []),
  ];
  // The analysis writes a note exactly when its verdict departs from the score
  // band (a No-go on 82, say). Folded away, the top of the page would contradict
  // itself with no visible reason, so it stays in view whenever that happens.
  const verdictOverridesScore =
    typeof score === "number" && verdict.tone !== verdictFromScore(score).tone;
  const overrideNote = verdictOverridesScore ? payload.decision?.note?.trim() : undefined;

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
            Analysed {formatDate(runFinishedAt({ endedAt: runEndedAt }, report))}
            {mode === "ai" && " · AI analysis"}
          </p>
        </div>
        <div className="result__actions">
          {web ? (
            // The browser build has no PDF engine; its print window saves a PDF (UX-20).
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => printPage()}
              title="Opens the print window; choose Save as PDF there"
            >
              <Icon name="file" size={16} />
              {PRINT_LABEL}
            </button>
          ) : (
            <button type="button" className="btn btn--secondary" onClick={() => void exportPdf()} disabled={exporting}>
              <Icon name="file" size={16} />
              {exporting ? "Creating PDF…" : "Export PDF"}
            </button>
          )}
          <button
            type="button"
            className="btn btn--ghost"
            title="The brief, verdict, scores, risks, next steps and sources as data, to keep or use in other tools"
            onClick={() => {
              void exportReportData(report, project.name).then(
                (text) => setExportNote({ tone: "good", text }),
                () => setExportNote({ tone: "bad", text: "Couldn't save the data file. Try again." }),
              );
            }}
          >
            <Icon name="file" size={16} />
            Data (JSON)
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
          {exportNote.filePath && window.forge?.showExport && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void window.forge?.showExport?.(exportNote.filePath as string)}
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

      {/* The answer first: verdict, the few numbers behind it and the next
          action. The reasoning and the rest of the plan are one click away
          rather than in the way. */}
      <SummaryCard
        titleId="verdict-title"
        tone={verdict.tone}
        eyebrow={
          <span className={`verdict-chip verdict-chip--${verdict.tone} verdict-chip--lg`}>
            <Icon name={verdictIcon} size={18} />
            {verdict.label}
          </span>
        }
        title={verdict.meaning}
        lede={takeaway(why, verdict.meaning)}
        caveat={overrideNote}
        facts={keyFacts}
        action={
          nextSteps.length > 0
            ? {
                label: settleFirst ? "Settle this first" : "Do this next",
                text: nextSteps[0],
                controls: (
                  <>
                    {verdict.tone === "nogo" ? (
                      <button type="button" className="btn btn--primary" onClick={onEditIdea}>
                        Change the idea
                      </button>
                    ) : (
                      <button type="button" className="btn btn--primary" onClick={onOpenWorkshop}>
                        Open the workshop
                      </button>
                    )}
                    {simulatorLabButton}
                  </>
                ),
              }
            : simulatorLabButton
              ? {
                  label: "Do this next",
                  text: `Look for a way past this ${verdict.label} in the Simulator Lab.`,
                  controls: simulatorLabButton,
                }
              : undefined
        }
      >
        <Details
          label="Why, and the full plan"
          hint={nextSteps.length > 1 ? `Reasoning and ${count(nextSteps.slice(0, 4).length, "step")}` : "Reasoning"}
        >
          <p className="verdict__why">{why}</p>
          {payload.decision?.note && !overrideNote && <p className="verdict__note">{payload.decision.note}</p>}
          {nextSteps.length > 0 && (
            <h3 className="review__sub">{settleFirst ? "What to settle before building anything" : "What to do next"}</h3>
          )}
          {nextSteps.length > 0 && (
            <ol className="numbered">
              {nextSteps.slice(0, 4).map((step, index) => (
                <li key={`${step}-${index}`}>{step}</li>
              ))}
            </ol>
          )}
        </Details>
      </SummaryCard>

      <div className="result__sections">
        <section className="card" aria-labelledby="scores-title">
          <h2 id="scores-title">How it scored</h2>
          <p className="card__lede">Higher is better on every line.</p>
          <ul className="scores">
            {DIMENSIONS.map((dimension) => {
              const value = payload.scorecard?.[dimension.key] ?? 0;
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
                </li>
              );
            })}
          </ul>
          <Details
            label="What each score is based on"
            hint={`${count(DIMENSIONS.length, "note")}, weakest: ${weakest.label.toLowerCase()} at ${weakest.value}`}
          >
            <dl className="facts facts--stacked">
              {DIMENSIONS.map((dimension) => (
                <React.Fragment key={dimension.key}>
                  <dt>{dimension.label}</dt>
                  <dd>{rationale[dimension.key]?.trim() || dimension.question}</dd>
                </React.Fragment>
              ))}
            </dl>
          </Details>
        </section>

        {tests && tests.requirements.length > 0 && (
          <section className="card" aria-labelledby="tests-title">
            <h2 id="tests-title">Numerical tests</h2>
            <p className="card__lede">
              {tests.sample ? "Sample model. " : ""}All targets met together in{" "}
              <strong>{formatPercent(tests.allPassRate)}</strong> of {tests.trials.toLocaleString("en-GB")} trials
              {diagnosisHead ? `. ${diagnosisHead}.` : "."}
            </p>
            {assumedTargets.length > 0 && (
              <p className="notice">
                <Icon name="info" size={16} />
                <span>
                  {mode === "demo"
                    ? "These are sample targets from demo mode, not taken from your description. Connect an AI to check your own limits."
                    : `${assumedTargets.length} of ${tests.requirements.length} targets use a threshold the app chose. Check those first.`}
                </span>
              </p>
            )}
            <Details
              label="Each target, what limits it, and the model"
              hint={`${count(tests.requirements.length, "target")}${tests.levers?.length ? `, ${count(tests.levers.length, "lever")} to change` : ""}`}
            >
              <p className="tests__intro">
                {tests.sample ? "Sample model shown in demo mode. " : ""}
                The app ran {tests.trials.toLocaleString("en-GB")} calculated trials, each with different realistic values
                for the uncertain quantities. All targets were met together in{" "}
                <strong>{formatPercent(tests.allPassRate)}</strong> of them.
              </p>
              {/* Measured, not guessed: one unchanged idea submitted five times
                  produced joint rates from 30% to 89%, because each run writes
                  its own model and they carried three, four and five targets.
                  The reader is told, because a number that moves that much
                  between runs should not be read as a fixed property of the
                  idea, and quietly reusing one run's model would make it
                  consistent rather than right. */}
              {/* Which thresholds came from the reader and which the app chose.
                  Measured across five runs of one unchanged idea: every target
                  the idea gave a number for came back identical, and every one
                  it did not moved — the case temperature by a factor of three,
                  15 to 50. So this is not a general warning about reliability,
                  it is a specific and fixable list. */}
              {(() => {
                const assumed = (tests.requirements ?? []).filter(
                  (requirement: any) => requirement.targetStated === false,
                );
                if (assumed.length === 0) {
                  return (
                    <p className="tests__caveat">
                      Every target below is a number you gave, so re-running this idea produces the same figures.
                    </p>
                  );
                }
                return (
                  <div className="assumed">
                    <p className="assumed__head">
                      {mode === "demo" ? (
                        // Demo targets are built-in samples, whatever the brief says (UX-10).
                        <>
                          {assumed.length} of {(tests.requirements ?? []).length} are sample targets from demo mode, not
                          taken from your description. Connect an AI to check your own limits.
                        </>
                      ) : (
                        <>
                          {assumed.length} of {(tests.requirements ?? []).length} targets use a threshold the app chose,
                          because the idea does not give one. These are the figures to check first.
                        </>
                      )}
                    </p>
                    <ul className="assumed__list">
                      {assumed.map((requirement: any, index: number) => (
                        <li key={index}>
                          <strong>{requirement.label}</strong>: assumed {requirement.op} {requirement.target}
                          {requirement.unit ? ` ${requirement.unit}` : ""}
                          {requirement.source ? ` — from "${requirement.source}", which states no number` : ""}
                        </li>
                      ))}
                    </ul>
                    <p className="assumed__why">
                      Targets you state are reproduced exactly on a re-run; targets the app assumes are not, and they are
                      the whole reason the percentage above moves between runs. Putting your own number on each of these
                      makes this analysis repeatable.
                    </p>
                  </div>
                );
              })()}
              {payload.computedScore && (
                /* The measured scores, each itemised. The point of showing the
                   arithmetic is that the reader can check it: the blended score
                   above it is an opinion the model wrote, and gave the same
                   input 25 on one run and 19 on another. A null here is a real
                   answer — it means nothing was measured, and inventing a number
                   for that is what this replaces. */
                <div className="computed">
                  <h3 className="computed__head">Worked out from the measurements</h3>
                  {(
                    [
                      ["buildability", "Can it be built?", payload.computedScore.buildability],
                      ["originality", "Is it new?", payload.computedScore.originality],
                      ["confidence", "How much was actually checked?", payload.computedScore.confidence],
                    ] as const
                  ).map(([key, label, entry]) => (
                    <div className="computed__row" key={key}>
                      <div className="computed__top">
                        <span className="computed__label">{label}</span>
                        <span className="computed__value">
                          {entry.value === null ? "not measured" : `${entry.value}/100`}
                        </span>
                      </div>
                      {entry.value === null ? (
                        <p className="computed__unmeasured">{entry.unmeasured}</p>
                      ) : (
                        <ul className="computed__components">
                          {entry.components.map((component, index) => (
                            <li key={index}>
                              <span className="computed__component-label">
                                {component.label}
                                {component.policy && (
                                  <abbr className="computed__policy" title="This threshold is a stated judgement, not a measurement.">
                                    {" "}judgement
                                  </abbr>
                                )}
                              </span>
                              <span className="computed__component-points">
                                {component.points} / {component.outOf}
                              </span>
                              <span className="computed__component-basis">{component.basis}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {tests.diagnosis && (
                <div className={`diagnosis diagnosis--${tests.diagnosis.kind}`}>
                  <h3 className="diagnosis__head">{diagnosisHead}</h3>
                  <p className="diagnosis__body">{tests.diagnosis.verdict}</p>
                  {/* The best case is the useful number: it says whether the idea
                      is possible at all, which a low pass rate on its own does
                      not. */}
                  <p className="diagnosis__ceiling">
                    With every uncertain quantity at the favourable end of its own stated range,{" "}
                    <strong>{formatPercent(tests.diagnosis.allPassCeiling)}</strong> of trials meet every target (now:{" "}
                    {formatPercent(tests.diagnosis.allPassBase)}).
                  </p>
                  {tests.diagnosis.retarget && tests.diagnosis.retarget.length > 0 && (
                    <>
                      {/* When nothing can pass, no single input helps and the
                          lever list is empty — but the specification is the way
                          forward, and it is the one thing the reader needs. */}
                      <p className="diagnosis__retarget-head">It becomes buildable at these targets instead:</p>
                      <ul className="diagnosis__retarget">
                        {tests.diagnosis.retarget.map((entry, index) => (
                          <li key={index}>
                            <strong>{entry.label}</strong>: {entry.op} {entry.from} → {entry.op} {entry.to}
                          </li>
                        ))}
                      </ul>
                      <p className="diagnosis__retarget-note">
                        These are figures the design already reaches in its best case, so meeting them needs no further
                        engineering.
                      </p>
                    </>
                  )}
                </div>
              )}
              {tests.levers && tests.levers.length > 0 && (
                <div className="levers">
                  <h3 className="levers__head">What would have to change</h3>
                  <p className="levers__intro">
                    Each line was measured by holding that one quantity at the favourable end of its range and re-running
                    all {tests.trials.toLocaleString("en-GB")} trials. None of these values is outside the range the
                    analysis already called plausible.
                  </p>
                  <ul className="levers__list">
                    {tests.levers.slice(0, 5).map((lever, index) => (
                      <li key={index}>
                        <strong>{lever.label}</strong>: {lever.likely} → {lever.movedTo}
                        {lever.unit ? ` ${lever.unit}` : ""} takes joint success from{" "}
                        {formatPercent(lever.allPassBefore)} to {formatPercent(lever.allPassAfter)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ul className="tests">
                {tests.requirements.map((item, index) => {
                  const tone = item.passRate >= 80 ? "go" : item.passRate >= 50 ? "hold" : "nogo";
                  return (
                    <li key={index}>
                      <div className="tests__head">
                        <strong>{item.label}</strong>
                        <span className={`badge badge--${tone === "go" ? "go" : tone === "hold" ? "overlap-medium" : "overlap-high"}`}>
                          Met in {formatPercent(item.passRate)} of trials
                        </span>
                      </div>
                      <div className="tests__bar" aria-hidden="true">
                        <span className={`tests__fill tests__fill--${tone}`} style={{ width: `${Math.max(2, item.passRate)}%` }} />
                      </div>
                      <p>
                        Needs {item.op === ">=" ? "at least" : "at most"} {formatNumber(item.target)}
                        {item.unit ? ` ${item.unit}` : ""}. Typical result {formatNumber(item.median)}
                        {item.unit ? ` ${item.unit}` : ""}, usually between {formatNumber(item.p5)} and {formatNumber(item.p95)}.
                        {item.mainDriver ? ` Most sensitive to: ${item.mainDriver.label.toLowerCase()}.` : ""}
                        {/* A second cause within 0.1 of the leader is close
                            enough that calling the leader "the" driver would
                            overstate it, so say both. */}
                        {item.drivers && item.drivers.length > 1
                          && item.drivers[0].influence - item.drivers[1].influence < 0.1
                          ? ` Almost as sensitive to ${item.drivers[1].label.toLowerCase()}, so treat these two as joint causes.`
                          : ""}
                      </p>
                    </li>
                  );
                })}
              </ul>
              <Details label="See the model" hint="Quantities, ranges and formulas">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Uncertain quantity</th>
                      <th scope="col">Low</th>
                      <th scope="col">Likely</th>
                      <th scope="col">High</th>
                      <th scope="col">Where the range comes from</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tests.inputs.map((input) => (
                      <tr key={input.name}>
                        <th scope="row">
                          {input.label}
                          {input.unit ? ` (${input.unit})` : ""}
                        </th>
                        <td>{formatNumber(input.low)}</td>
                        <td>{formatNumber(input.likely)}</td>
                        <td>{formatNumber(input.high)}</td>
                        <td>{input.basis ?? "Estimate"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ul className="tests__formulas">
                  {tests.outputs.map((output) => (
                    <li key={output.name}>
                      {output.label}
                      {output.unit ? ` (${output.unit})` : ""} = <code>{output.formula}</code>
                    </li>
                  ))}
                </ul>
                <p className="tests__fine">
                  The AI chose the quantities, ranges and formulas; the app did the arithmetic. A model is only as good as
                  its ranges, so check them against your own measurements.
                </p>
              </Details>
            </Details>
          </section>
        )}

        {labs && (
          <section className="card" aria-labelledby="labs-title">
            <h2 id="labs-title">Real-world simulations</h2>
            <p className="card__lede">
              Domain: <strong>{labs.domain ?? "general"}</strong>. Measured with {count(toolsRan, "real tool")} and
              public databases, not AI opinion.
            </p>
            <Details
              label="Results from each tool"
              hint={[
                count(toolsRan, "tool"),
                explorer?.attempted ? `${count(explorer.attempted, "candidate")} explored` : "",
                labs.papers?.length ? count(labs.papers.length, "paper") : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              <p className="tests__intro">
                Domain: <strong>{labs.domain ?? "general"}</strong>. Actual tools and public databases, not AI opinion:
                {labs.ran.docking && " AutoDock Vina molecular docking,"}
                {labs.ran.cheminfo && " RDKit cheminformatics,"}
                {labs.ran.bioactivity && " ChEMBL bioactivity,"}
                {labs.ran.fda && " openFDA,"}
                {labs.ran.protein && " UniProt,"}
                {labs.ran.circuit && " Modified Nodal Analysis circuit solver,"}
                {labs.ran.physics && " SymPy physics checks,"}
                {labs.ran.math && " SymPy symbolic math,"}
                {labs.ran.engineering && " engineering formulas,"}
                {labs.ran.market && " Monte-Carlo market sizing,"}
                {labs.ran.unitEconomics && " unit economics,"}
                {labs.ran.worldBank && " World Bank data,"}
                {labs.ran.secEdgar && " SEC EDGAR filings,"}
                {labs.ran.github && " GitHub landscape,"}
                {labs.ran.trials && " ClinicalTrials.gov,"}
                {labs.ran.targets && " Open Targets,"}
                {labs.ran.europePmc && " EuropePMC,"}
                {labs.ran.explorer && " autonomous candidate exploration,"}
                {labs.ran.papers && " CrossRef/arXiv papers."}
              </p>

              {labs.compounds.map((compound: any) => (
                <div key={compound.name} style={{ marginBottom: 18 }}>
                  <h3 className="review__sub">{compound.name}</h3>
                  {compound.docking && compound.docking.length > 0 && compound.docking.map((dock: any) => {
                    const refGap = dock.referenceAffinity !== undefined ? dock.bestAffinity - dock.referenceAffinity : null;
                    const tone = dock.bestAffinity <= -8 ? "go" : dock.bestAffinity <= -6 ? "overlap-medium" : "overlap-high";
                    return (
                      <div key={dock.targetKey} className="tests__intro" style={{ marginTop: 6 }}>
                        <span className={`badge badge--${tone}`} style={{ marginRight: 8 }}>
                          Best binding {dock.bestAffinity} kcal/mol
                        </span>
                        <strong>AutoDock Vina against {dock.targetLabel}</strong>
                        {dock.pdb && <span style={{ color: "var(--color-ink-dim)" }}> · PDB {dock.pdb}</span>}
                        {/* How much this particular receptor's ranking is worth,
                            measured rather than asserted. It varies enormously
                            between targets — from -0.25 to +0.66 on the bundled
                            set — so one blanket caveat about docking would be
                            useless where it matters most. "Not measured" is
                            shown as itself, never as reassurance. */}
                        {dock.rankingAccuracy ? (
                          <p
                            className={`dock-accuracy dock-accuracy--${
                              dock.rankingAccuracy.spearmanRho >= 0.6
                                ? "good"
                                : dock.rankingAccuracy.spearmanRho >= 0.3
                                  ? "weak"
                                  : "bad"
                            }`}
                          >
                            <strong>
                              {dock.rankingAccuracy.spearmanRho < 0
                                ? "Ranking measured backwards for this target"
                                : dock.rankingAccuracy.spearmanRho >= 0.6
                                  ? "Ranking measured reliable for this target"
                                  : "Ranking measured weak for this target"}
                            </strong>{" "}
                            — Spearman {dock.rankingAccuracy.spearmanRho >= 0 ? "+" : ""}
                            {dock.rankingAccuracy.spearmanRho} against measured affinities for{" "}
                            {dock.rankingAccuracy.ligands} molecules (p ={" "}
                            {dock.rankingAccuracy.pValue < 0.001 ? "<0.001" : dock.rankingAccuracy.pValue}).{" "}
                            {dock.rankingAccuracy.note}
                          </p>
                        ) : (
                          <p className="dock-accuracy dock-accuracy--unknown">
                            Ranking reliability for this target has not been measured, so there is no figure for how
                            much to trust the order. That is not the same as a good result.
                          </p>
                        )}
                        <p style={{ marginTop: 4 }}>
                          Five poses: {dock.poses.map((p: number) => p.toFixed(2)).join(", ")} kcal/mol. Vina took {dock.seconds.toFixed(1)} s at exhaustiveness {dock.exhaustiveness}.
                          {dock.referenceAffinity !== undefined && (
                            <>
                              {" "}Reference ligand {dock.referenceName}: {dock.referenceAffinity} kcal/mol —{" "}
                              {refGap !== null && refGap > 1
                                ? `this compound binds ~${refGap.toFixed(1)} kcal/mol weaker, roughly ${Math.round(Math.pow(10, refGap / 1.4))}× lower potency if the model were a perfect predictor.`
                                : "comparable or stronger."}
                            </>
                          )}
                        </p>
                      </div>
                    );
                  })}
                  {compound.cheminfo && (
                    <div className="tests__intro" style={{ marginTop: 6 }}>
                      <strong>RDKit cheminformatics:</strong> QED {compound.cheminfo.qedDrugLikeness}, logP {compound.cheminfo.logP},
                      MW {compound.cheminfo.molecularWeight}, PSA {compound.cheminfo.polarSurfaceArea} Å², rotatable bonds {compound.cheminfo.rotatableBonds}.
                      Predicted log BB {compound.cheminfo.predictedLogBb}
                      {" — "}{compound.cheminfo.likelyCrossesBloodBrainBarrier ? "likely crosses the blood–brain barrier." : "unlikely to cross the blood–brain barrier."}
                      {compound.cheminfo.structuralAlerts.length > 0 && (
                        <p style={{ marginTop: 4 }}>
                          <strong>Structural alerts:</strong>{" "}
                          {compound.cheminfo.structuralAlerts.map((alert: any, index: number) => (
                            <span key={index} className="badge badge--overlap-medium" style={{ marginRight: 4, marginBottom: 4 }}>
                              {alert.catalog} · {alert.name}
                            </span>
                          ))}
                        </p>
                      )}
                    </div>
                  )}
                  {compound.chembl && (
                    <div className="tests__intro" style={{ marginTop: 6 }}>
                      <strong>
                        <a href={compound.chembl.url} target="_blank" rel="noreferrer">ChEMBL {compound.chembl.chemblId}</a>
                      </strong>{" "}— {compound.chembl.activityCount} measured bioactivities.
                      {compound.chembl.topTargets.length > 0 && (
                        <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                          {compound.chembl.topTargets.slice(0, 5).map((target: any, index: number) => (
                            <li key={index}>{target.target} · {target.measurement} = {target.value} {target.units}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              ))}

              {labs.circuits && labs.circuits.length > 0 && labs.circuits.map((circuit: any, i: number) => (
                <div key={i} style={{ marginTop: 14 }}>
                  <h3 className="review__sub">DC circuit simulation</h3>
                  <p className="tests__intro">{circuit.description}</p>
                  <table style={{ width: "100%", marginTop: 8, borderCollapse: "collapse", fontSize: "0.9rem" }}>
                    <thead>
                      <tr><th scope="col" style={{ textAlign: "left" }}>Node</th><th scope="col" style={{ textAlign: "right" }}>Voltage (V)</th></tr>
                    </thead>
                    <tbody>
                      {Object.entries(circuit.nodeVoltages).map(([node, v]: [string, any]) => (
                        <tr key={node}>
                          <th scope="row" style={{ textAlign: "left", fontWeight: 400 }}>{node}</th>
                          <td style={{ textAlign: "right" }}>{Number(v).toFixed(4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="tests__fine" style={{ marginTop: 8 }}>
                    Total resistor power dissipation: <strong>{(circuit.totalResistorPowerW * 1000).toFixed(3)} mW</strong>.
                  </p>
                </div>
              ))}

              {labs.physicsChecks && labs.physicsChecks.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Physics / unit checks</h3>
                  <ul className="overlap-list">
                    {labs.physicsChecks.map((check: any, i: number) => {
                      const tone = check.error ? "overlap-high" : check.withinTolerance ? "go" : check.dimensionsMatch === false ? "overlap-high" : "overlap-medium";
                      const label = check.error ? "Error" : check.withinTolerance ? "Matches" : check.dimensionsMatch === false ? "Dimensions wrong" : `Off by ${check.ratioActualOverTarget}×`;
                      return (
                        <li key={i}>
                          <span className={`badge badge--${tone}`}>{label}</span>
                          <strong>{check.claim}</strong>
                          <p>
                            {check.formula && <>Formula: <code>{check.formula}</code>. </>}
                            {check.siValue && <>SI result: <code>{check.siValue}</code>. </>}
                            {check.target && <>Target: <code>{check.target}</code>. </>}
                            {check.error && <>Error: {check.error}</>}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {labs.fda && labs.fda.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">openFDA</h3>
                  {labs.fda.map((fda: any, i: number) => (
                    <div key={i} className="tests__intro">
                      <strong>{fda.brandName || fda.genericName || "Unknown"}</strong>
                      {fda.indications && <p><strong>Approved indications:</strong> {fda.indications.slice(0, 500)}{fda.indications.length > 500 ? "…" : ""}</p>}
                      {fda.warnings && <p><strong>Warnings:</strong> {fda.warnings.slice(0, 400)}{fda.warnings.length > 400 ? "…" : ""}</p>}
                      {fda.totalAdverseReports !== undefined && (
                        <p>
                          <strong>{fda.totalAdverseReports.toLocaleString("en-GB")}</strong> adverse-event reports on FAERS.
                          {fda.topReactions && fda.topReactions.length > 0 && (
                            <> Top reactions: {fda.topReactions.slice(0, 5).map((r: any) => `${r.term} (${r.count.toLocaleString("en-GB")})`).join(", ")}.</>
                          )}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {labs.proteins && labs.proteins.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">UniProt protein data</h3>
                  <ul className="overlap-list">
                    {labs.proteins.map((protein: any) => (
                      <li key={protein.accession}>
                        <span className="badge badge--go">{protein.id}</span>
                        <strong><a href={protein.url} target="_blank" rel="noreferrer">{protein.accession}</a></strong>
                        <p>{protein.name}{protein.length ? ` · ${protein.length} residues` : ""}{protein.organism ? ` · ${protein.organism}` : ""}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.clinicalTrials && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">ClinicalTrials.gov</h3>
                  <p className="tests__intro">
                    <strong>{labs.clinicalTrials.totalCount}</strong> studies found for{" "}
                    <em>{labs.clinicalTrials.queryTerms.join(" + ")}</em>.{" "}
                    <a href={labs.clinicalTrials.queryUrl} target="_blank" rel="noreferrer">Open search</a>
                  </p>
                  <ul className="overlap-list">
                    {labs.clinicalTrials.trials.slice(0, 5).map((trial: any) => (
                      <li key={trial.nctId}>
                        <span className="badge badge--go">{trial.phase}</span>
                        <strong><a href={trial.url} target="_blank" rel="noreferrer">{trial.title}</a></strong>
                        <p>{trial.nctId} · {trial.status}{trial.conditions.length > 0 && ` · ${trial.conditions.join(", ")}`}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.diseaseTargets && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Open Targets — known biology</h3>
                  <p className="tests__intro">
                    Human genetics and biology link <strong>{labs.diseaseTargets.targetCount}</strong> proteins to <em>{labs.diseaseTargets.diseaseName}</em>. The highest-evidence targets:{" "}
                    <a href={labs.diseaseTargets.url} target="_blank" rel="noreferrer">Open full list</a>
                  </p>
                  <ul className="overlap-list">
                    {labs.diseaseTargets.topTargets.slice(0, 5).map((target: any) => (
                      <li key={target.symbol}>
                        <span className="badge badge--go">Evidence {target.score}</span>
                        <strong>{target.symbol}</strong>
                        <p>{target.name}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.explorer && labs.explorer.candidates && labs.explorer.candidates.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Autonomous exploration — {labs.explorer.attempted} candidates tried, {labs.explorer.rounds} round{labs.explorer.rounds === 1 ? "" : "s"}</h3>
                  <p style={{ margin: "4px 0 10px", color: "var(--color-ink-muted)" }}>
                    The AI proposed many different concrete approaches; each was then run through the real lab tools
                    (docking, cheminfo, physics, circuit MNA, business arithmetic, engineering formulas) and scored on
                    actual numbers, not opinion.{" "}
                    {(() => {
                      /**
                       * Do not crown a winner of a tie.
                       *
                       * Every one of the twelve candidates in a real run scored
                       * 20/100, and this still announced a "top candidate" and
                       * drew one with an accent border and a "top" badge. The
                       * scoring had not separated them at all; the one shown
                       * first was whichever the sort happened to leave there.
                       * Presenting that as a result is inventing a finding, so
                       * when the best score is shared, say that instead.
                       */
                      const best = labs.explorer.candidates[0];
                      const tied = labs.explorer.candidates.filter(
                        (c: any) => c.score === best.score,
                      ).length;
                      return tied > 1 ? (
                        <>
                          All {tied} candidates scored the same{" "}
                          <strong>{best.score}/100</strong>, so this run did not
                          find one approach better than another.
                        </>
                      ) : (
                        <>
                          Top candidate: <strong>{best.title}</strong> at{" "}
                          <strong>{best.score}/100</strong>.
                        </>
                      );
                    })()}
                  </p>
                  {/*
                    * Twelve candidates, each a dense technical paragraph, made
                    * this one card 3623px tall: nearly four screens inside a
                    * two-column grid whose rows are as tall as their tallest
                    * card, so the 298px card beside it left 3325px of blank
                    * space. Folding the list away shortens the card to roughly
                    * its heading and summary, which both removes that dead zone
                    * and stops the page opening on a wall of jargon nobody asked
                    * for yet. Nothing is removed: the line above says what the
                    * run found, and the full report still prints every one.
                    */}
                  <Details
                    label={
                      /* Never call a subset "all": more were tried than are listed here. */
                      labs.explorer.candidates.length > 8
                        ? `See the top 8 of the ${labs.explorer.candidates.length} approaches`
                        : `See all ${labs.explorer.candidates.length} approaches`
                    }
                    hint="How each came about, and how completely each was tested"
                  >
                    {/*
                      * A tree, not a flat list. Ranked alone, a refinement looked
                      * exactly like a fresh proposal and a crossover of two
                      * approaches looked like a third unrelated one, so the
                      * thing the engine is for -- this came from those two, and
                      * here is what it took from each -- was recorded and never
                      * shown.
                      */}
                    <CandidateTree explorer={labs.explorer as ForgeExplorerReport} />
                  </Details>
                </div>
              )}

              {explorer?.buildRoute && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Build route for the winning candidate</h3>
                  <BuildRouteView route={explorer.buildRoute} />
                </div>
              )}

              {labs.marketSize && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Market size — Monte-Carlo</h3>
                  <p style={{ margin: "4px 0 10px", color: "var(--color-ink-muted)" }}>
                    {labs.marketSize.trials.toLocaleString("en-GB")} Monte-Carlo simulations with the AI's own uncertainty
                    ranges. Numbers are {labs.marketSize.currency} per year.
                  </p>
                  <table className="results-table" style={{ width: "100%" }}>
                    <thead><tr><th>Stage</th><th>p5</th><th>Median</th><th>Mean</th><th>p95</th></tr></thead>
                    <tbody>
                      {(["tam","sam","som"] as const).map((key) => (
                        <tr key={key}>
                          <td style={{ textTransform: "uppercase" }}>{key}</td>
                          <td>{labs.marketSize[key].p5.toLocaleString("en-GB")}</td>
                          <td><strong>{labs.marketSize[key].median.toLocaleString("en-GB")}</strong></td>
                          <td>{labs.marketSize[key].mean.toLocaleString("en-GB")}</td>
                          <td>{labs.marketSize[key].p95.toLocaleString("en-GB")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {labs.unitEconomics && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Unit economics</h3>
                  <ul className="overlap-list">
                    <li><strong>LTV</strong>: {labs.unitEconomics.ltv.toLocaleString("en-GB")} · <strong>CAC</strong>: {labs.unitEconomics.cac.toLocaleString("en-GB")} · <strong>LTV/CAC</strong>: {labs.unitEconomics.ltvToCac ?? "n/a"} <span className={labs.unitEconomics.verdict === "healthy" ? "badge badge--go" : labs.unitEconomics.verdict === "risky" ? "badge" : "badge badge--nogo"}>{labs.unitEconomics.verdict}</span></li>
                    <li>ARPU {labs.unitEconomics.arpuPerMonth}/mo at {labs.unitEconomics.grossMarginPct}% gross margin, churn {(labs.unitEconomics.churnPerMonth * 100).toFixed(1)}%/mo → average lifetime {labs.unitEconomics.expectedLifetimeMonths} months.</li>
                    <li>Payback: <strong>{labs.unitEconomics.paybackMonths} months</strong>.</li>
                  </ul>
                </div>
              )}

              {labs.worldBank && labs.worldBank.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">World Bank indicators</h3>
                  <ul className="overlap-list">
                    {labs.worldBank.map((wb: any, index: number) => (
                      <li key={index}>
                        <a href={wb.url} target="_blank" rel="noreferrer">{wb.indicatorName}</a> for {wb.country} ({wb.year}): <strong>{wb.value.toLocaleString("en-GB")}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.secEdgar && labs.secEdgar.hits && labs.secEdgar.hits.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">SEC EDGAR — US public companies</h3>
                  <p style={{ margin: "4px 0 8px", color: "var(--color-ink-muted)" }}>
                    <strong>{labs.secEdgar.totalMatches.toLocaleString("en-GB")}</strong> filings mention this term.{" "}
                    <a href={labs.secEdgar.queryUrl} target="_blank" rel="noreferrer">Open full search</a>
                  </p>
                  <ul className="overlap-list">
                    {labs.secEdgar.hits.slice(0, 5).map((hit: any, index: number) => (
                      <li key={index}>
                        <strong><a href={hit.url} target="_blank" rel="noreferrer">{hit.companyName.split("  ")[0]}</a></strong>
                        {hit.form && <> · {hit.form}</>}
                        {hit.fileDate && <> · {hit.fileDate}</>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.githubRepos && labs.githubRepos.repos && labs.githubRepos.repos.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">GitHub landscape</h3>
                  <p style={{ margin: "4px 0 8px", color: "var(--color-ink-muted)" }}>
                    <strong>{labs.githubRepos.total.toLocaleString("en-GB")}</strong> public repositories related to the term.
                  </p>
                  <ul className="overlap-list">
                    {labs.githubRepos.repos.map((repo: any, index: number) => (
                      <li key={index}>
                        <strong><a href={repo.url} target="_blank" rel="noreferrer">{repo.fullName}</a></strong>
                        {" "}★ {repo.stars.toLocaleString("en-GB")}{repo.language ? ` · ${repo.language}` : ""}
                        {repo.description && <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>{repo.description}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.mathResults && labs.mathResults.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Mathematics (SymPy / SciPy)</h3>
                  <ul className="overlap-list">
                    {labs.mathResults.map((result: any, index: number) => (
                      <li key={index}>
                        <span className="badge badge--go">{result.kind}</span>
                        <strong>{result.description}</strong>
                        <p><code>{result.input}</code> → <strong>{result.output}</strong></p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.engineeringChecks && labs.engineeringChecks.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Engineering (closed-form)</h3>
                  <ul className="overlap-list">
                    {labs.engineeringChecks.map((check: any, index: number) => (
                      <li key={index}>
                        <strong>{check.title}</strong> <span className={check.verdict === "safe" ? "badge badge--go" : check.verdict === "fails" ? "badge badge--nogo" : "badge"}>{check.verdict ?? check.kind}</span>
                        <p>
                          {Object.entries(check.outputs).map(([key, value]) => (
                            <span key={key} style={{ marginRight: 12 }}>
                              <code>{key.replace(/_/g, " ")}</code>: <strong>{String(value)}</strong>
                            </span>
                          ))}
                        </p>
                        {check.formula && <p style={{ color: "var(--color-ink-muted)", margin: "2px 0 0" }}><code>{check.formula}</code></p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.europePmc && labs.europePmc.hits && labs.europePmc.hits.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">EuropePMC</h3>
                  <ul className="overlap-list">
                    {labs.europePmc.hits.slice(0, 4).map((hit: any, index: number) => (
                      <li key={index}>
                        <span className="badge">{hit.type}</span>
                        <strong>{hit.url ? <a href={hit.url} target="_blank" rel="noreferrer">{hit.title}</a> : hit.title}</strong>
                        <p>{hit.author ?? ""}{hit.year ? ` · ${hit.year}` : ""}{hit.venue ? ` · ${hit.venue}` : ""}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {labs.papers && labs.papers.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <h3 className="review__sub">Scholarly papers</h3>
                  {/*
                    * A citation list is consulted, not read in sequence. At 846px
                    * this was the tallest block in its card and helped push that
                    * card to 2515px against a 298px neighbour, and the grid rows
                    * turn every such mismatch into blank space. Folded away, the
                    * count still says what was found and one click still opens
                    * every reference.
                    */}
                  <Details
                    label={<>{labs.papers.length} paper{labs.papers.length === 1 ? "" : "s"} found</>}
                    hint="Titles, authors and links"
                  >
                  <ul className="overlap-list">
                    {labs.papers.map((paper: any, i: number) => (
                      <li key={i}>
                        <span className="badge badge--go">{paper.source === "arxiv" ? "arXiv" : "CrossRef"}</span>
                        <strong>{paper.url ? <a href={paper.url} target="_blank" rel="noreferrer">{paper.title}</a> : paper.title}</strong>
                        <p>
                          {paper.authors.slice(0, 3).join(", ")}
                          {paper.year ? ` · ${paper.year}` : ""}
                          {paper.venue ? ` · ${paper.venue}` : ""}
                          {paper.citationCount !== undefined ? ` · cited ${paper.citationCount}×` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                  </Details>
                </div>
              )}

              {labs.skipped && labs.skipped.length > 0 && (
                <Details label="What did not run" hint={`${count(labs.skipped.length, "check")}, with the reason`}>
                  <ul style={{ paddingLeft: 18, margin: "8px 0 0" }}>
                    {labs.skipped.map((reason: string, index: number) => (<li key={index}>{reason}</li>))}
                  </ul>
                </Details>
              )}
            </Details>
          </section>
        )}

        {compounds && compounds.length > 0 && (
          <section className="card" aria-labelledby="compounds-title">
            <h2 id="compounds-title">Compound checks</h2>
            <p className="card__lede">
              {count(compounds.length, "compound")} checked against PubChem;{" "}
              {compounds.filter((item) => !item.oralRuleBreaks?.length).length} pass the oral-medicine screen.
            </p>
            <Details label="Data for each compound" hint="Weight, rule breaks, hazards and PubChem links">
              <p className="tests__intro">
                Real data from PubChem (US National Institutes of Health) for the compounds this idea depends on. The
                oral-medicine screen is two standard rules of thumb (Lipinski and Veber). It says whether a molecule is
                the kind that can be absorbed as a pill, not whether it treats anything.
              </p>
              <ul className="overlap-list">
                {compounds.map((item) => (
                  <li key={item.name}>
                    <span className={`badge badge--${item.oralRuleBreaks?.length ? "overlap-medium" : "go"}`}>
                      {item.oralRuleBreaks?.length
                        ? `Breaks ${item.oralRuleBreaks.length} oral-medicine rule${item.oralRuleBreaks.length === 1 ? "" : "s"}`
                        : "Passes the oral-medicine screen"}
                    </span>
                    <strong>
                      {item.name}
                      {item.formula ? ` · ${item.formula}` : ""}
                    </strong>
                    <p>
                      {[
                        item.molecularWeight !== undefined ? `${item.molecularWeight} g/mol` : "",
                        item.logP !== undefined ? `logP ${item.logP}` : "",
                        item.hBondDonors !== undefined ? `${item.hBondDonors} H-bond donors` : "",
                        item.hBondAcceptors !== undefined ? `${item.hBondAcceptors} acceptors` : "",
                        item.polarSurfaceArea !== undefined ? `polar surface ${item.polarSurfaceArea} Å²` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {item.oralRuleBreaks && item.oralRuleBreaks.length > 0 && <p>{item.oralRuleBreaks.join(". ")}.</p>}
                    {item.hazards && item.hazards.length > 0 && <p>Hazards: {item.hazards.join("; ")}.</p>}
                    {item.url && (
                      <a href={item.url} target="_blank" rel="noreferrer">
                        Open on PubChem
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </Details>
          </section>
        )}

        {review && review.objections.length > 0 && (
          <section className="card" aria-labelledby="review-title">
            <h2 id="review-title">Critical review</h2>
            <p className="tests__intro">
              {review.reviewers.join(" and ")} challenged this result.{" "}
              {review.objections.filter((item) => item.stands).length} of {review.objections.length} objections stand
              {review.adjustments.overall
                ? `, which changed the overall score by ${review.adjustments.overall > 0 ? "+" : ""}${review.adjustments.overall} points.`
                : "."}
            </p>
            <Details
              label="Objections and rulings"
              hint={`${count(review.objections.length, "objection")}, ${review.objections.filter((item) => item.stands).length} still standing${
                review.decisiveTests.length ? ` · ${count(review.decisiveTests.length, "test")} that would settle it` : ""
              }`}
            >
              <ul className="overlap-list">
                {review.objections.map((item, index) => (
                  <li key={index}>
                    <span
                      className={`badge badge--${
                        !item.stands ? "go" : item.severity === "minor" ? "overlap-medium" : "overlap-high"
                      }`}
                    >
                      {!item.stands ? "Answered" : item.severity === "fatal" ? "Fatal if true" : item.severity === "serious" ? "Serious" : "Minor"}
                    </span>
                    <strong>{item.claim}</strong>
                    <p>{item.ruling}</p>
                  </li>
                ))}
              </ul>
              {review.conclusion && <p className="review__conclusion">{review.conclusion}</p>}
              {review.decisiveTests.length > 0 && (
                <>
                  <h3 className="review__sub">Real-world tests that would settle it</h3>
                  <ol className="steps">
                    {review.decisiveTests.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ol>
                </>
              )}
            </Details>
          </section>
        )}

        <section className="card" aria-labelledby="risks-title">
          <h2 id="risks-title">Biggest risks</h2>
          <Details
            label="Risks, hard problems and assumptions"
            hint={[
              count(Math.min(risks.length, 6), "risk"),
              payload.technical?.keySubproblems.length
                ? count(Math.min(payload.technical.keySubproblems.length, 5), "hard problem")
                : "",
              payload.assumptions.length ? count(Math.min(payload.assumptions.length, 5), "assumption") : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          >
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
          </Details>
        </section>

        {payload.technical && (
          <section className="card" aria-labelledby="technical-title">
            <h2 id="technical-title">Can it be built?</h2>
            <dl className="facts facts--stacked">
              <dt>Technology readiness</dt>
              <dd>
                Level {payload.technical.trlLevel} of 9
                {TRL_MEANING[payload.technical.trlLevel] ? ` — ${TRL_MEANING[payload.technical.trlLevel]}` : ""}
                <small className="facts__note">The scale runs from 1 (an idea on paper) to 9 (proven in real use).</small>
              </dd>
            </dl>
            <Details
              label="The engineering assessment"
              hint={
                payload.technical.rationale
                  ? `About ${payload.technical.rationale.trim().split(/\s+/).length} words`
                  : "None was returned"
              }
            >
              <p>{payload.technical.rationale || "No written assessment was returned."}</p>
            </Details>
          </section>
        )}

        <section className="card" aria-labelledby="novelty-title">
          <h2 id="novelty-title">Does it already exist?</h2>
          <p className="card__lede">
            {closeMatches.length === 0
              ? "No close existing work was named."
              : `${count(closeMatches.length, "close match", "close matches")} named; the closest has ${closestOverlap} overlap.`}
          </p>
          {sourceCount === 0 && (
            <p className="notice">
              <Icon name="info" size={16} />
              <span>
                No patent or product database was searched for this run, so this view comes from the AI’s general
                knowledge only. Add a patent search service in the workshop’s advanced settings to check real sources.
              </span>
            </p>
          )}
          <Details
            label="What sets it apart, and what is close"
            hint={[
              payload.novelty?.differentiators.length
                ? count(Math.min(payload.novelty.differentiators.length, 5), "difference")
                : "",
              closeMatches.length ? count(Math.min(closeMatches.length, 5), "close match", "close matches") : "",
              sources.length ? count(sources.length, "source") : "",
            ]
              .filter(Boolean)
              .join(" · ") || "The written assessment"}
          >
            {payload.novelty?.rationale ? <p>{payload.novelty.rationale}</p> : null}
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
                {/* Another list to consult rather than read: see the note on papers above. */}
                <Details label={<>{sources.length} source{sources.length === 1 ? "" : "s"} checked</>} hint="Titles and links">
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
                </Details>
              </>
            )}
          </Details>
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
