// The Simulator Lab panel. Its header says what the run is trying now, what
// it has used against its budget, and which labs it can and cannot use; below
// it, each attempt the run has made.
//
// Copy rules:
// 1. A measurement with no provenance reads "not measured: <reason>", never
//    a number (see simlabFormat.ts).
// 2. Labs the run cannot use are listed under "Labs not available this run",
//    each with its reason.
//
// It reads from a SimLabSource via subscribe and unsubscribes on unmount.
// The source comes from the caller; no IPC is wired here yet.
import { useEffect, useState } from "react";
import type { SimLabAttempt, SimLabSource, SimLabStatus } from "./simlabContract.js";
import {
  formatCap,
  formatDuration,
  formatMeasurementSource,
  formatMeasurementValue,
  formatRunState,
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

const Attempt = ({ attempt, index }: { attempt: SimLabAttempt; index: number }) => (
  <li className={`simlab__attempt simlab__attempt--${attempt.decision}`}>
    <p>
      <strong>
        {index + 1}. {attempt.change}
      </strong>{" "}
      <span className="simlab__decision">{attempt.decision}</span>
    </p>
    <p className="simlab__muted">Why: {attempt.why}</p>
    <p className="simlab__muted">Decision: {attempt.reason}</p>
    <ul className="simlab__measurements">
      {attempt.measurements.map((m) => {
        const source = formatMeasurementSource(m);
        return (
          <li key={m.name}>
            {m.name} {formatMeasurementValue(m)}
            {source && <span className="simlab__muted"> ({source})</span>}
          </li>
        );
      })}
    </ul>
  </li>
);

const Attempts = ({ attempts }: { attempts: SimLabAttempt[] }) => (
  <section className="simlab__attempts">
    <h3>Attempts</h3>
    {attempts.length > 0 ? (
      <ol>
        {attempts.map((a, i) => (
          <Attempt key={i} attempt={a} index={i} />
        ))}
      </ol>
    ) : (
      <p className="simlab__muted">No attempts yet.</p>
    )}
  </section>
);

/** The panel for one status. Pure: renders what it is given. */
export const SimulatorLabView = ({ status }: { status: SimLabStatus }) => (
  <section className="simlab">
    <Header status={status} />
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
  return <SimulatorLabView status={status} />;
};
