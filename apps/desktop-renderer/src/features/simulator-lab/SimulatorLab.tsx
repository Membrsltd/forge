// The Simulator Lab panel. Run controls (pause, resume, stop, budget) sit
// under the header. Its header says what the run is trying now, what
// it has used against its budget, and which labs it can and cannot use; below
// it, the best attempt so far against each target, progress (with a warning
// when the run looks like it is spinning), the archive grid, then each
// attempt made.
//
// Copy rules:
// 1. A measurement with no provenance reads "not measured: <reason>", never
//    a number (see simlabFormat.ts). It is never styled as a result, and
//    nothing on the panel counts or totals measurements.
// 2. Labs the run cannot use are listed under "Labs not available this run",
//    each with its reason.
//
// It reads from a SimLabSource via subscribe and unsubscribes on unmount.
// The source comes from the caller; no IPC is wired here yet.
import { SimLabStage } from "./SimLabStage.js";
import { useEffect, useState } from "react";
import type {
  SimLabArchive,
  SimLabAttempt,
  SimLabCaps,
  SimLabMeasurement,
  SimLabScreeningRejection,
  SimLabSource,
  SimLabStatus,
  SimLabTarget,
} from "./simlabContract.js";
import {
  formatCap,
  formatDuration,
  formatMeasurementSource,
  formatMeasurementValue,
  formatRunState,
  formatTargetLimit,
  formatTargetValue,
  meetsEveryTarget,
  readTarget,
  recordRound,
  roundsSinceImprovement,
  spinningWarning,
  targetSeries,
  type SimLabRound,
  BUDGET_LABELS,
  EMPTY_BUDGET_DRAFT,
  validateBudget,
  type BudgetDraft,
  type BudgetField,
  readMargin,
  vetStatus,
} from "./simlabFormat.js";
import "./simulator-lab.css";

const Labs = ({ status }: { status: SimLabStatus }) => (
  <div className="simlab__labs-row">
    <section className="simlab__labs simlab__labs--available">
      <h3>Labs available this run</h3>
      {status.labs.available.length > 0 ? (
        <ul>
          {status.labs.available.map((lab) => (
            <li key={lab.id}>{lab.name}</li>
          ))}
        </ul>
      ) : (
        <p className="simlab__muted">No labs are available this run, so nothing can be measured.</p>
      )}
    </section>
    <section className="simlab__labs simlab__labs--missing">
      <h3>Labs not available this run</h3>
      {status.labs.notAvailable.length > 0 ? (
        <ul>
          {status.labs.notAvailable.map((lab) => (
            <li key={lab.id}>
              {lab.name} - {lab.reason}
            </li>
          ))}
        </ul>
      ) : (
        <p className="simlab__muted">Every lab this run asks for is available.</p>
      )}
    </section>
  </div>
);

const Header = ({ status }: { status: SimLabStatus }) => {
  const { inFlight, budget } = status;
  // Motion is driven from the run's own state, so a stopped or paused run is
  // still. See the motion block in simulator-lab.css.
  const running = status.state === "running";
  return (
    <header className="simlab__header">
      <h2 className="simlab__title" data-running={running}>
        Simulator Lab
      </h2>
      <p className={`simlab__state simlab__state--${status.state}`}>
        {formatRunState(status.state, status.stoppedBecause)}
      </p>
      {inFlight ? (
        <div className="simlab__flight" data-running={running}>
          <p className="simlab__flight-label">Attempt in flight</p>
          <p>
            <strong>Changing:</strong> {inFlight.change}
          </p>
          <p>
            <strong>Why:</strong> {inFlight.why}
          </p>
        </div>
      ) : (
        <p className="simlab__flight simlab__muted">No attempt in flight</p>
      )}
      <dl className="simlab__figures">
        <div>
          <dt>Elapsed</dt>
          <dd>{formatDuration(status.elapsedMs)}</dd>
        </div>
        <div>
          <dt>Attempts made</dt>
          <dd>{status.attempts.length}</dd>
        </div>
      </dl>
      <dl className="simlab__figures simlab__budget" aria-label="Budget used">
        <div>
          <dt>Wall-clock</dt>
          <dd>
            {formatDuration(budget.used.wallClockMs)} of {formatCap(budget.limits.wallClockMs)}
          </dd>
        </div>
        <div>
          <dt>Model calls</dt>
          <dd>
            {budget.used.modelCalls} of {budget.limits.modelCalls}
          </dd>
        </div>
        <div>
          <dt>Attempts</dt>
          <dd>
            {budget.used.attempts} of {budget.limits.maxAttempts}
          </dd>
        </div>
      </dl>
      <Labs status={status} />
    </header>
  );
};

const decisionLabel = (d: SimLabAttempt["decision"]) => (d === "kept" ? "Kept" : "Rejected");

/**
 * One measurement. A value with its lab and run is a result; anything else is
 * "not measured: <reason>", shown muted and with no value or source, so it can
 * never be read, styled or added up as a result.
 */
const Measurement = ({ m }: { m: SimLabMeasurement }) => {
  const source = formatMeasurementSource(m);
  if (source === null) {
    return (
      <li className="simlab__measurement simlab__measurement--not-measured">
        {m.name} {formatMeasurementValue(m)}
      </li>
    );
  }
  return (
    <li className="simlab__measurement simlab__measurement--result">
      {m.name} <strong className="simlab__value">{formatMeasurementValue(m)}</strong>{" "}
      <span className="simlab__provenance">{source}</span>
    </li>
  );
};

const Attempt = ({ attempt, number }: { attempt: SimLabAttempt; number: number }) => (
  <li className={`simlab__attempt simlab__attempt--${attempt.decision}`}>
    <p>
      <strong className="simlab__change">
        {number}. {attempt.change}
      </strong>{" "}
      <span className={`simlab__decision simlab__decision--${attempt.decision}`}>{decisionLabel(attempt.decision)}</span>
    </p>
    <p className="simlab__why">Why: {attempt.why}</p>
    <p className="simlab__tools">
      Tools: {attempt.tools.length > 0 ? attempt.tools.join(", ") : "none recorded"}
    </p>
    <ul className="simlab__measurements">
      {attempt.measurements.map((m, i) => (
        <Measurement key={`${m.name}-${i}`} m={m} />
      ))}
    </ul>
    <p className="simlab__reason">
      {decisionLabel(attempt.decision)} because: {attempt.reason}
    </p>
  </li>
);

/** Every attempt the run has made, newest first. Nothing here is summed. */
const Attempts = ({ attempts }: { attempts: SimLabAttempt[] }) => (
  <section className="simlab__attempts">
    <h3>Attempts, newest first</h3>
    {attempts.length > 0 ? (
      <ol reversed>
        {attempts
          .map((a, i) => ({ a, number: i + 1 }))
          .reverse()
          .map(({ a, number }) => (
            <Attempt key={number} attempt={a} number={number} />
          ))}
      </ol>
    ) : (
      <p className="simlab__muted">No attempts yet.</p>
    )}
  </section>
);

const TargetRow = ({ target, attempt }: { target: SimLabTarget; attempt: SimLabAttempt }) => {
  const r = readTarget(target, attempt);
  const name = <span className="simlab__target-name">{target.name}</span>;
  // Compact, as the spec words it ("onset: 31 min, target ≤20"); the limit's
  // unit is the measured value's unit, and stays on the title for the bare limit.
  const goal = (
    <span className="simlab__target-value" title={`target ${formatTargetValue(target)}`}>
      target {formatTargetLimit(target)}
    </span>
  );
  if (r.kind === "not-measured") {
    return (
      <li className="simlab__target simlab__target--not-measured">
        {name}: {r.reason}, {goal}
      </li>
    );
  }
  return (
    <li className={`simlab__target simlab__target--${r.met ? "met" : "short"}`}>
      {name}: <strong className="simlab__value">{r.value}</strong>, {goal};{" "}
      <span className="simlab__distance">{r.distance}</span>; <span className="simlab__provenance">{r.source}</span>
    </li>
  );
};

/**
 * The best attempt so far, against each target. Distances come only from
 * measurements with provenance (see readTarget), never from the source's own
 * distance figures.
 */
const reasonText = (reason: unknown) =>
  typeof reason === "string" && reason.trim() ? reason.trim().replace(/\.$/, "") : "no reason given";

const BestSoFar = ({ status, targets }: { status: SimLabStatus; targets: SimLabTarget[] }) => {
  const best = status.bestSoFar ? status.attempts[status.bestSoFar.attemptIndex] : undefined;
  const bestNumber = status.bestSoFar ? status.bestSoFar.attemptIndex + 1 : 0;
  // Only a kept attempt is announced as meeting every target. One that met
  // them all and was still rejected is named as such, with the reason.
  const keptAndMeets = (a: SimLabAttempt) => a.decision === "kept" && meetsEveryTarget(a, targets);
  const meeting = best && keptAndMeets(best)
    ? bestNumber
    : status.attempts.map((a, i) => (keptAndMeets(a) ? i + 1 : 0)).filter(Boolean).pop();
  const metButRejected = status.attempts
    .map((a, i) => ({ a, n: i + 1 }))
    .filter(({ a }) => a.decision === "rejected" && meetsEveryTarget(a, targets));
  const ended = status.state === "stopped";
  const noWay = ended && targets.length > 0 && !meeting;
  const noTargets = ended && targets.length === 0;
  return (
    <section className="simlab__best">
      <h3>Best so far</h3>
      {noTargets && (
        <p className="simlab__no-targets">The run ended with no targets set, so nothing could be judged.</p>
      )}
      {noWay && (
        <p className="simlab__no-way">
          {metButRejected.length > 0
            ? "The run ended with no kept attempt meeting every target."
            : "No way was found to meet every target with measured results before the run ended."}
        </p>
      )}
      {meeting && <p className="simlab__found">Attempt {meeting} meets every target.</p>}
      {metButRejected.map(({ a, n }) => (
        <p key={n} className="simlab__met-rejected">
          Attempt {n} met every target but was rejected: {reasonText(a.reason)}.
        </p>
      ))}
      {status.attempts.length === 0 ? (
        <p className="simlab__muted">No attempts yet, so there is no best so far.</p>
      ) : !best ? (
        <p className="simlab__muted">No attempt has been kept yet.</p>
      ) : (
        <>
          <p className="simlab__best-attempt">
            Attempt {bestNumber}: {best.change}
          </p>
          {targets.length > 0 ? (
            <ul className="simlab__targets">
              {targets.map((t) => (
                <TargetRow key={t.name} target={t} attempt={best} />
              ))}
            </ul>
          ) : (
            <p className="simlab__muted">No targets were given, so no distance can be worked out.</p>
          )}
        </>
      )}
    </section>
  );
};

type CellView =
  | { state: "measured"; value: string; source: string }
  | { state: "not-measured"; reason: string }
  | { state: "empty" };

/**
 * What one archive cell shows. Measured only when the attempt behind it has a
 * value with a provenance for that blocker; the source's own "measured" mark
 * is not enough on its own.
 */
const readCell = (status: SimLabStatus, blocker: string, column: string): CellView => {
  const cell = status.archive.cells.find((c) => c.blocker === blocker && c.column === column);
  if (!cell || cell.state === "empty") return { state: "empty" };
  // A cell the source holds back stays held back, whatever value its attempt has.
  if (cell.state === "not-measured") return { state: "not-measured", reason: cell.reason };
  const attempt = status.attempts[cell.attemptIndex];
  const m = attempt?.measurements.find((x) => x.name === blocker);
  if (!m) return { state: "not-measured", reason: "not measured: no lab reported it" };
  const source = formatMeasurementSource(m);
  return source === null
    ? { state: "not-measured", reason: formatMeasurementValue(m) }
    : { state: "measured", value: formatMeasurementValue(m), source };
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const AXIS: Record<SimLabArchive["columnAxis"], [string, string]> = {
  mechanism: ["mechanism", "mechanisms"],
  "cost-band": ["cost band", "cost bands"],
};

const Cell = ({ blocker, column, view }: { blocker: string; column: string; view: CellView }) => {
  const where = `${blocker}, ${column}`;
  const common = { "data-state": view.state, "data-blocker": blocker, "data-column": column };
  if (view.state === "measured") {
    return (
      <td {...common} className="simlab__cell simlab__cell--measured" aria-label={`${where}: measured, ${view.value} ${view.source}`}>
        <strong className="simlab__value">{view.value}</strong> <span className="simlab__provenance">{view.source}</span>
      </td>
    );
  }
  if (view.state === "not-measured") {
    return (
      <td {...common} className="simlab__cell simlab__cell--not-measured" aria-label={`${where}: ${view.reason}`}>
        {view.reason}
      </td>
    );
  }
  return (
    <td {...common} className="simlab__cell simlab__cell--empty" aria-label={`${where}: empty, nothing tried yet`}>
      empty
    </td>
  );
};

const Legend = () => (
  <ul className="simlab__legend" aria-label="What the cells mean">
    <li data-state="measured">
      <span className="simlab__swatch" aria-hidden="true" /> measured: a value a lab produced, with the lab and run it came from
    </li>
    <li data-state="not-measured">
      <span className="simlab__swatch" aria-hidden="true" /> {"not measured: <reason>"}: tried or predicted, but no lab
      produced a value; not counted as filled
    </li>
    <li data-state="empty">
      <span className="simlab__swatch" aria-hidden="true" /> empty: nothing tried yet
    </li>
  </ul>
);

/**
 * The margin a screen logged for a rejected candidate, exactly as logged, or
 * "margin not logged: <reason>" with no number at all. Always a prediction.
 */
const Margin = ({ r }: { r: SimLabScreeningRejection }) => {
  const m = readMargin(r.predictedMargin);
  if (!m.logged) {
    return (
      <span className="simlab__margin" data-margin="not-logged">
        {m.text}
        {m.predictedBy ? ` (${m.predictedBy})` : ""}
      </span>
    );
  }
  return (
    <span className="simlab__margin" data-margin="logged" data-value={m.value}>
      predicted margin {m.value} {m.unit} on {m.target} (a prediction, not a measurement)
      {m.predictedBy ? `, predicted by ${m.predictedBy}` : ""}
    </span>
  );
};

/**
 * Every candidate the screen turned away before any lab ran, newest first.
 * Each is "predicted, never made": never styled as a measurement, and never
 * counted as an attempt or an archive cell.
 */
const Screened = ({ rejections }: { rejections: SimLabScreeningRejection[] }) => (
  <section className="simlab__screened">
    <h4>Screened out before any lab ran</h4>
    <p className="simlab__screened-count">Screened out: {rejections.length}</p>
    {rejections.length > 0 ? (
      <ol reversed>
        {rejections
          .map((r, i) => ({ r, i }))
          .reverse()
          .map(({ r, i }) => (
            <li key={i} className="simlab__rejection simlab__predicted">
              <p>
                <span className="simlab__rejection-change">{r.change}</span> —{" "}
                <span className="simlab__predicted-label">predicted, never made</span>
              </p>
              <p className="simlab__rejection-reason">Screened out: {r.reason}</p>
              <p>
                <Margin r={r} />
              </p>
            </li>
          ))}
      </ol>
    ) : (
      <p className="simlab__muted">Nothing screened out yet.</p>
    )}
  </section>
);

/**
 * The archive as a grid: a row per blocker, a column per mechanism or cost
 * band. "Filled" counts measured cells only.
 */
/** Measured cells only, out of every blocker x column cell: the grid's own count. */
const filledCells = (status: SimLabStatus) => {
  const { blockers, columns } = status.archive;
  const measured = blockers.flatMap((b) => columns.map((c) => readCell(status, b, c))).filter((v) => v.state === "measured").length;
  return { measured, total: blockers.length * columns.length };
};

const ArchiveGrid = ({ status }: { status: SimLabStatus }) => {
  const { blockers, columns, columnAxis } = status.archive;
  const views = blockers.map((b) => columns.map((c) => readCell(status, b, c)));
  const { measured } = filledCells(status);
  const [one, many] = AXIS[columnAxis];
  return (
    <section className="simlab__archive">
      <h3>Archive</h3>
      {blockers.length === 0 || columns.length === 0 ? (
        <p className="simlab__muted">The archive has no cells yet.</p>
      ) : (
        <>
          <p className="simlab__archive-filled">
            Archive cells filled: {measured} of {blockers.length * columns.length}
          </p>
          {/*
            Scrolls inside its own box. With long mechanism names a run builds
            dozens of columns, 172px each, and this table was about 4,500px wide
            in a 960px panel — which dragged the whole page sideways, so a
            horizontal scrollbar ran along the foot of the screen even when the
            table itself was nowhere in view. A region that scrolls has to be
            reachable by keyboard and named, or it is its own accessibility fault.
          */}
          <div className="simlab__grid-scroll" role="region" aria-label="Archive table, scrolls sideways" tabIndex={0}>
          <table className="simlab__grid">
            <caption>
              Archive: {plural(blockers.length, "blocker", "blockers")} by {plural(columns.length, one, many)}
            </caption>
            <thead>
              <tr>
                <th scope="col">Blocker</th>
                {columns.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {blockers.map((b, i) => (
                <tr key={b}>
                  <th scope="row">{b}</th>
                  {columns.map((c, j) => (
                    <Cell key={c} blocker={b} column={c} view={views[i]![j]!} />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </>
      )}
      <Legend />
      <Screened rejections={status.screeningRejections} />
    </section>
  );
};

/**
 * Progress: counts of what the run has done, each target's best-so-far
 * distance by round, and a warning when the run looks like it is spinning.
 * Counts are tallies of attempts, screenings and measured cells; nothing
 * that was not measured is counted or drawn.
 */
const Progress = ({
  status,
  targets,
  history,
}: {
  status: SimLabStatus;
  targets: SimLabTarget[];
  history: SimLabRound[];
}) => {
  const warning = spinningWarning(history, status.attempts.length);
  const filled = filledCells(status);
  return (
    <section className="simlab__metrics">
      <h3>Progress</h3>
      {warning && (
        <p className="simlab__spinning" role="alert">
          {warning}
        </p>
      )}
      {status.attempts.length === 0 ? (
        <p className="simlab__muted">No attempts yet, so there is no progress to show.</p>
      ) : (
        <>
          <dl className="simlab__figures">
            <div className="simlab__metric">
              <dt>Attempts</dt>
              <dd>{status.attempts.length}</dd>
            </div>
            <div className="simlab__metric">
              <dt>Expensive evaluations saved by screening</dt>
              <dd>{status.screeningRejections.length}</dd>
            </div>
            <div className="simlab__metric">
              <dt>Archive cells filled</dt>
              <dd>
                {filled.measured} of {filled.total}
              </dd>
            </div>
            <div className="simlab__metric">
              <dt>Rounds since last improvement</dt>
              <dd>{targets.length > 0 ? roundsSinceImprovement(status.attempts, targets) : "not worked out: no targets given"}</dd>
            </div>
          </dl>
          <h4>Best-so-far distance to each target, by round</h4>
          {targets.length > 0 ? (
            <ul className="simlab__series">
              {targetSeries(status.attempts, targets).map((s) =>
                s.notMeasured !== null ? (
                  <li
                    key={s.target.name}
                    className="simlab__series-target simlab__series-target--not-measured"
                    data-target={s.target.name}
                  >
                    {s.target.name} {s.notMeasured}
                  </li>
                ) : (
                  <li key={s.target.name} className="simlab__series-target" data-target={s.target.name}>
                    <span className="simlab__target-name">{s.target.name}</span>
                    <ol className="simlab__points">
                      {s.points.map((p) => (
                        <li key={p.round} className="simlab__point" data-round={p.round} data-distance={p.distance}>
                          {p.text}
                        </li>
                      ))}
                    </ol>
                  </li>
                ),
              )}
            </ul>
          ) : (
            <p className="simlab__muted">No targets were given, so no distance can be drawn.</p>
          )}
        </>
      )}
    </section>
  );
};

/** What the controls show and do; the container owns it. */
export interface ControlsModel {
  caps: SimLabCaps;
  draft: BudgetDraft;
  fieldErrors: Partial<Record<BudgetField, string>>;
  error: string | null;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onStop: () => Promise<void>;
  onDraft: (field: BudgetField, value: string) => void;
  onApplyBudget: () => Promise<void>;
}

const STATE_WORD: Record<SimLabStatus["state"], string> = {
  idle: "Not started",
  running: "Running",
  paused: "Paused",
  stopped: "Ended",
};

/**
 * Pause, Resume, Stop and the budget limits. Each button is enabled only in
 * a state where its action makes sense and the source can do it. Nothing
 * here says an action worked: the run state shown is the source's own.
 */
const Controls = ({ status, model }: { status: SimLabStatus; model: ControlsModel }) => {
  const { caps, draft, fieldErrors, error } = model;
  const { state, budget } = status;
  const ended = state === "stopped";
  const used: Record<BudgetField, string> = {
    wallClockS: `Wall-clock: ${formatDuration(budget.used.wallClockMs)} used of ${formatCap(budget.limits.wallClockMs)}`,
    modelCalls: `Model calls: ${budget.used.modelCalls} used of ${budget.limits.modelCalls}`,
    maxAttempts: `Attempts: ${budget.used.attempts} used of ${budget.limits.maxAttempts}`,
  };
  const dataBudget: Record<BudgetField, string> = { wallClockS: "wallClock", modelCalls: "modelCalls", maxAttempts: "maxAttempts" };
  const cannot = [
    !caps.canPause && "This source cannot pause a run.",
    !caps.canResume && "This source cannot resume a run.",
    !caps.canStop && "This source cannot stop a run.",
    !caps.canSetBudget && "This source cannot change the budget.",
  ].filter(Boolean) as string[];
  return (
    <section className="simlab__controls" aria-label="Run controls">
      <h3>Controls</h3>
      <p className="simlab__control-state">Run state: {STATE_WORD[state]}</p>
      {ended && <p className="simlab__muted">This run has ended and cannot be resumed.</p>}
      <div className="simlab__buttons">
        <button
          type="button"
          data-action="pause"
          aria-label="Pause the run"
          disabled={!caps.canPause || state !== "running"}
          onClick={() => void model.onPause()}
        >
          Pause
        </button>
        <button
          type="button"
          data-action="resume"
          aria-label="Resume the run"
          disabled={!caps.canResume || state !== "paused"}
          onClick={() => void model.onResume()}
        >
          Resume
        </button>
        <button
          type="button"
          data-action="stop"
          aria-label="Stop the run for good"
          disabled={!caps.canStop || ended}
          onClick={() => void model.onStop()}
        >
          Stop
        </button>
      </div>
      {cannot.map((c) => (
        <p key={c} className="simlab__muted">
          {c}
        </p>
      ))}
      {error && (
        <p className="simlab__control-error" role="alert">
          {error}
        </p>
      )}
      <form
        className="simlab__budget-form"
        aria-label="Budget limits"
        onSubmit={(e) => {
          e.preventDefault();
          void model.onApplyBudget();
        }}
      >
        {(["wallClockS", "modelCalls", "maxAttempts"] as const).map((field) => {
          const id = `simlab-budget-${field}`;
          const err = fieldErrors[field];
          return (
            <div key={field} className="simlab__budget-field">
              <label htmlFor={id}>
                {BUDGET_LABELS[field]} limit{field === "wallClockS" ? ", in seconds" : ""}
              </label>
              <input
                id={id}
                name={field}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={draft[field]}
                aria-invalid={err ? true : undefined}
                aria-describedby={err ? `${id}-used ${id}-error` : `${id}-used`}
                onChange={(e) => model.onDraft(field, e.target.value)}
              />
              <span id={`${id}-used`} className="simlab__budget-used" data-budget={dataBudget[field]}>
                {used[field]}
              </span>
              {err && (
                <span id={`${id}-error`} className="simlab__control-error" role="alert">
                  {err}
                </span>
              )}
            </div>
          );
        })}
        <button type="submit" aria-label="Apply the budget limits" disabled={!caps.canSetBudget || ended}>
          Apply budget
        </button>
      </form>
    </section>
  );
};

/** The panel for one status. Pure: renders what it is given. */
export const SimulatorLabView = ({
  status: sourceStatus,
  targets = [],
  history = [],
  controls,
  mock = false,
}: {
  status: SimLabStatus;
  targets?: SimLabTarget[];
  history?: SimLabRound[];
  controls?: ControlsModel;
  /** True when the source is the built-in mock rather than the labs. */
  mock?: boolean;
}) => {
  // Every path below reads measurements from here: a value from a lab this
  // run does not have is "not measured", never a number.
  const status = vetStatus(sourceStatus);
  return (
    <section className="simlab" data-stopped={status.state === "stopped"}>
      {mock && (
        <p className="simlab__mock-note callout callout--hold" role="note">
          Running on a mock source. The Simulator Lab is not connected to the labs yet, so every number here comes from a
          built-in example run, not from a lab.
        </p>
      )}
      <Header status={status} />
      {/*
        The run seen rather than read, directly under the header where the eye
        lands. Everything below it stays: the stage is for taking in at a
        glance and the sections that follow are for checking, and a reader
        doing the second needs the words and the provenance.
      */}
      <SimLabStage
        attempts={status.attempts}
        targets={targets}
        archive={status.archive}
        running={status.state === "running"}
        inFlight={status.inFlight ? status.inFlight.change : null}
      />
      {controls && <Controls status={status} model={controls} />}
      <BestSoFar status={status} targets={targets} />
      <Progress status={status} targets={targets} history={history} />
      <ArchiveGrid status={status} />
      <Attempts attempts={status.attempts} />
    </section>
  );
};

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/\.$/, "");

/** Subscribes to a Simulator Lab source, shows its latest status, and drives its controls. */
export const SimulatorLab = ({ source }: { source: SimLabSource }) => {
  const [status, setStatus] = useState<SimLabStatus>(() => source.getStatus());
  // One entry per completed round, kept here because the status is only a snapshot.
  const [history, setHistory] = useState<SimLabRound[]>(() => recordRound([], vetStatus(source.getStatus()), source.job.targets));
  const [caps] = useState<SimLabCaps>(() => source.caps());
  const [draft, setDraft] = useState<BudgetDraft>(EMPTY_BUDGET_DRAFT);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<BudgetField, string>>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setHistory(recordRound([], vetStatus(source.getStatus()), source.job.targets));
    return source.subscribe((event) => {
      if (event.type !== "status") return;
      setStatus(event.status);
      setHistory((h) => recordRound(h, vetStatus(event.status), source.job.targets));
    });
  }, [source]);

  // Runs one control. A throw or rejection is shown as it is; success shows
  // nothing, because the run state the panel shows is the source's own.
  const act = async (verb: string, run: () => void | Promise<void>) => {
    setError(null);
    try {
      await run();
    } catch (e) {
      setError(`Could not ${verb}: ${messageOf(e)}. The run is still ${STATE_WORD[source.getStatus().state].toLowerCase()}.`);
    }
  };
  const controls: ControlsModel = {
    caps,
    draft,
    fieldErrors,
    error,
    onPause: () => act("pause", () => source.pause()),
    onResume: async () => {
      if (source.getStatus().state === "stopped") {
        setError("This run has ended and cannot be resumed.");
        return;
      }
      await act("resume", () => source.resume());
    },
    onStop: () => act("stop", () => source.stop()),
    onDraft: (field, value) => setDraft((d) => ({ ...d, [field]: value })),
    onApplyBudget: async () => {
      setError(null);
      const checked = validateBudget(draft, caps.budgetCeiling);
      if (!checked.ok) {
        setFieldErrors(checked.fieldErrors);
        setError(checked.message);
        return;
      }
      setFieldErrors({});
      try {
        await source.setBudget(checked.budget);
        setDraft(EMPTY_BUDGET_DRAFT);
      } catch (e) {
        setError(`Could not change the budget: ${messageOf(e)}. The limits are unchanged.`);
      }
    },
  };
  return <SimulatorLabView status={status} targets={source.job.targets} history={history} controls={controls} mock={source.mock === true} />;
};
