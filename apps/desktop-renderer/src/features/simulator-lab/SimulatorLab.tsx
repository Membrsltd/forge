// The Simulator Lab panel. Its header says what the run is trying now, what
// it has used against its budget, and which labs it can and cannot use; below
// it, the best attempt so far against each target, then each attempt made.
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
import { useEffect, useState } from "react";
import type { SimLabAttempt, SimLabMeasurement, SimLabSource, SimLabStatus, SimLabTarget } from "./simlabContract.js";
import {
  formatCap,
  formatDuration,
  formatMeasurementSource,
  formatMeasurementValue,
  formatRunState,
  formatTargetValue,
  meetsEveryTarget,
  readTarget,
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
  return (
    <header className="simlab__header">
      <h2 className="simlab__title">Simulator Lab</h2>
      <p className={`simlab__state simlab__state--${status.state}`}>
        {formatRunState(status.state, status.stoppedBecause)}
      </p>
      {inFlight ? (
        <div className="simlab__flight">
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
  const goal = <span className="simlab__target-value">target {formatTargetValue(target)}</span>;
  if (r.kind === "not-measured") {
    return (
      <li className="simlab__target simlab__target--not-measured">
        {name} {r.reason}; {goal}
      </li>
    );
  }
  return (
    <li className={`simlab__target simlab__target--${r.met ? "met" : "short"}`}>
      {name} <strong className="simlab__value">{r.value}</strong>{" "}
      <span className="simlab__provenance">{r.source}</span>; {goal};{" "}
      <span className="simlab__distance">{r.distance}</span>
    </li>
  );
};

/**
 * The best attempt so far, against each target. Distances come only from
 * measurements with provenance (see readTarget), never from the source's own
 * distance figures.
 */
const BestSoFar = ({ status, targets }: { status: SimLabStatus; targets: SimLabTarget[] }) => {
  const best = status.bestSoFar ? status.attempts[status.bestSoFar.attemptIndex] : undefined;
  const bestNumber = status.bestSoFar ? status.bestSoFar.attemptIndex + 1 : 0;
  const meeting = best && meetsEveryTarget(best, targets)
    ? bestNumber
    : status.attempts.map((a, i) => (meetsEveryTarget(a, targets) ? i + 1 : 0)).filter(Boolean).pop();
  const noWay = status.state === "stopped" && targets.length > 0 && !meeting;
  return (
    <section className="simlab__best">
      <h3>Best so far</h3>
      {noWay && (
        <p className="simlab__no-way">
          No way was found to meet every target with measured results before the run ended.
        </p>
      )}
      {meeting && <p className="simlab__found">Attempt {meeting} meets every target.</p>}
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

/** The panel for one status. Pure: renders what it is given. */
export const SimulatorLabView = ({ status, targets = [] }: { status: SimLabStatus; targets?: SimLabTarget[] }) => (
  <section className="simlab">
    <Header status={status} />
    <BestSoFar status={status} targets={targets} />
    <Attempts attempts={status.attempts} />
  </section>
);

/** Subscribes to a Simulator Lab source and shows its latest status. */
export const SimulatorLab = ({ source }: { source: SimLabSource }) => {
  const [status, setStatus] = useState<SimLabStatus>(() => source.getStatus());
  useEffect(
    () =>
      source.subscribe((event) => {
        if (event.type === "status") setStatus(event.status);
      }),
    [source],
  );
  return <SimulatorLabView status={status} targets={source.job.targets} />;
};
