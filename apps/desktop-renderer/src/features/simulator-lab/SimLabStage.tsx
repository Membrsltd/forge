/**
 * The run, seen rather than read.
 *
 * The panel told you everything in sentences and numbers, which is honest and
 * unreadable at a glance: the convergence that took a target from 31 minutes
 * short to met was a bulleted list, and the archive of what had been tried was
 * a table of words. Nothing moved, so a run that was working looked identical
 * to one that was stuck.
 *
 * Everything here is drawn from the run's own figures. There is no decoration
 * standing in for data: a cell lights because an attempt took it, a line falls
 * because a distance fell, and when nothing was measured nothing is drawn.
 *
 * Deliberately domain-agnostic. A blocker, a mechanism and a distance to a
 * target are the same shapes whether the thing being designed is a molecule, a
 * gearbox or an alloy, so this draws the search itself rather than the
 * chemistry. The one chemistry-specific view, a molecule's structure, belongs
 * beside this and not inside it.
 */
import type { SimLabArchive, SimLabAttempt, SimLabTarget } from "./simlabContract.js";

/** One target's distance as it stood after each attempt that measured it. */
export type DistanceTrace = {
  target: string;
  unit: string;
  /** Attempt index and the distance then. Only attempts that measured it. */
  points: { attempt: number; distance: number }[];
  met: boolean;
};

/**
 * How each target's distance moved, attempt by attempt.
 *
 * Computed here from each attempt's own measurements against the run's
 * targets, because an attempt does not carry its distances: the status sends
 * measurements per attempt and distances only for the best so far. An earlier
 * draft reached for attempt.distances through a cast, which compiles, finds
 * nothing, and draws an empty chart without complaining.
 *
 * Best-so-far rather than per-attempt: a search tries worse things on purpose,
 * and a line that leaps about every time an experiment fails says nothing
 * about whether the run is getting anywhere. An attempt that measured nothing
 * adds no point at all rather than repeating the last one, so a flat stretch
 * means tried and failed to improve, never failed to measure.
 */
export const traceDistances = (
  attempts: readonly SimLabAttempt[],
  targets: readonly SimLabTarget[]
): DistanceTrace[] => {
  const byTarget = new Map<string, DistanceTrace>();
  const best = new Map<string, number>();

  attempts.forEach((attempt, index) => {
    for (const target of targets) {
      const measurement = attempt.measurements.find((m) => m.name === target.name);
      if (!measurement || measurement.value === null) continue;
      // The same arithmetic the engine uses: zero once the target is met,
      // otherwise how far short in the target's own unit.
      const shortfall =
        target.comparator === "<="
          ? Math.max(0, measurement.value - target.value)
          : Math.max(0, target.value - measurement.value);
      const seen = best.get(target.name);
      if (seen !== undefined && shortfall >= seen) continue;
      best.set(target.name, shortfall);
      const trace =
        byTarget.get(target.name) ??
        ({ target: target.name, unit: target.unit, points: [], met: false } satisfies DistanceTrace);
      trace.points.push({ attempt: index + 1, distance: shortfall });
      trace.met = shortfall === 0;
      byTarget.set(target.name, trace);
    }
  });
  return [...byTarget.values()];
};

/** A falling line per target, drawn from the run's own distances. */
const ConvergenceChart = ({ traces, attempts }: { traces: DistanceTrace[]; attempts: number }) => {
  if (traces.length === 0 || attempts === 0) {
    return (
      <p className="simlab-stage__empty">
        Nothing has been measured yet, so there is no distance to draw.
      </p>
    );
  }
  const width = 100;
  const height = 42;
  const span = Math.max(attempts, 2);
  /*
   * Where each line is now, as a fraction of the box.
   *
   * Computed once and used twice: by the stretched SVG for the line, and by
   * the HTML markers laid over it. The markers are not in the SVG because the
   * box is stretched to the panel and anything round inside it comes out an
   * ellipse — a dot that ended up wider than the chart was tall.
   */
  const placed = traces.map((trace) => {
    const top = Math.max(...trace.points.map((p) => p.distance), 1);
    /*
     * Distance on the vertical, nought at the floor.
     *
     * The first version put met at the ceiling, so every line shot upward at
     * the moment it succeeded and the chart read as targets getting worse
     * while the legend beside it said "met". Far from the target is high;
     * reaching it is the line coming to rest on the floor.
     */
    const at = (p: { attempt: number; distance: number }) => ({
      x: (p.attempt / span) * width,
      y: 4 + (1 - p.distance / top) * (height - 6),
    });
    const path = trace.points.map((p, i) => {
      const { x, y } = at(p);
      return `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
    }).join(" ");
    const last = trace.points[trace.points.length - 1];
    return { trace, path, head: last ? at(last) : null };
  });

  return (
    <div className="simlab-stage__plot">
      <svg
        className="simlab-stage__chart"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`How far each target still is, over ${attempts} attempts`}
      >
        {placed.map(({ trace, path }) => (
          <g key={trace.target} className="simlab-stage__trace" data-met={trace.met}>
            <path d={path} className="simlab-stage__trace-line" />
          </g>
        ))}
      </svg>
      {placed.map(({ trace, head }) =>
        head ? (
          <span
            key={trace.target}
            className="simlab-stage__head"
            data-met={trace.met}
            style={{ left: `${(head.x / width) * 100}%`, top: `${(head.y / height) * 100}%` }}
          />
        ) : null
      )}
    </div>
  );
};

/**
 * The archive as a grid that fills.
 *
 * Rows are the blockers attempts attacked, columns the mechanisms they used,
 * and a cell lights when something took it. This is the search's own picture
 * of where it has been and where it has not, and it reads at a glance in a way
 * the equivalent table never did.
 */
const ArchiveGrid = ({ archive }: { archive: SimLabArchive }) => {
  if (archive.blockers.length === 0 || archive.columns.length === 0) {
    return <p className="simlab-stage__empty">No cell has been taken yet.</p>;
  }
  const at = (blocker: string, column: string) =>
    archive.cells.find((c) => c.blocker === blocker && c.column === column);
  return (
    <div
      className="simlab-stage__grid"
      style={{ gridTemplateColumns: `repeat(${archive.columns.length}, minmax(0, 1fr))` }}
      role="img"
      aria-label={`${archive.cells.filter((c) => c.state === "measured").length} of ${archive.cells.length} cells taken`}
    >
      {archive.blockers.map((blocker) =>
        archive.columns.map((column) => {
          const cell = at(blocker, column);
          const state = cell?.state ?? "empty";
          return (
            <span
              key={`${blocker}|${column}`}
              className="simlab-stage__cell"
              data-state={state}
              // The attempt index drives the fill order, so the grid lights up
              // in the order the search actually found things.
              style={
                cell && cell.state === "measured"
                  ? { animationDelay: `${cell.attemptIndex * 28}ms` }
                  : undefined
              }
              title={`${blocker} by ${column}: ${state === "measured" ? "measured" : state === "not-measured" ? "tried, nothing measured" : "not tried"}`}
            />
          );
        })
      )}
    </div>
  );
};

/**
 * The molecule an attempt is about, drawn.
 *
 * The SVG comes from the chemistry toolkit in the app's own process, not from
 * anything the page composed, and it is rendered as markup because that is
 * what a drawing is. It carries no script and no external reference — RDKit
 * emits paths and text — and nothing here interpolates into it.
 */
const Structure = ({ svg, label, delayMs }: { svg: string; label: string; delayMs: number }) => (
  <figure
    className="simlab-stage__structure"
    aria-label={label}
    style={{ animationDelay: `${delayMs}ms` }}
    dangerouslySetInnerHTML={{ __html: svg }}
  />
);

export type SimLabStageProps = {
  attempts: readonly SimLabAttempt[];
  targets: readonly SimLabTarget[];
  archive: SimLabArchive;
  running: boolean;
  /** What the run is doing right now, when it is doing something. */
  inFlight: string | null;
};

export const SimLabStage = ({ attempts, targets, archive, running, inFlight }: SimLabStageProps) => {
  const traces = traceDistances(attempts, targets);
  const taken = archive.cells.filter((c) => c.state === "measured").length;

  /*
   * What the run is doing, as a pure function of its status.
   *
   * No state and no effects on purpose. The panel's tests render components by
   * calling them, which is how they check structure without a DOM, and a hook
   * in this tree gets null back from React and takes the whole page down. The
   * arrival animation comes from the key changing instead: a new attempt
   * remounts the line, which replays the CSS, and that is both simpler than a
   * timer and correct when attempts arrive faster than one can be read.
   */
  /*
   * The most recent molecules, newest first.
   *
   * Only attempts that carry a drawing: a change to a cost or a tolerance has
   * no structure, and an empty frame beside one that does would read as a
   * molecule the lab failed to draw.
   */
  const drawn = [...attempts].reverse().filter((a) => typeof a.structure === "string").slice(0, 6);

  const newest = attempts[attempts.length - 1];
  const saying = inFlight ?? newest?.change ?? (running ? "Thinking" : "Nothing tried yet");

  return (
    <section className="simlab-stage" data-running={running} aria-label="The search as it runs">
      <div className="simlab-stage__panel">
        <h3 className="simlab-stage__heading">How far from the targets</h3>
        <ConvergenceChart traces={traces} attempts={attempts.length} />
        <ul className="simlab-stage__legend">
          {traces.map((trace) => (
            <li key={trace.target} data-met={trace.met}>
              {trace.target}
              <span className="simlab-stage__legend-value">
                {trace.met
                  ? "met"
                  : `${trace.points[trace.points.length - 1]?.distance ?? 0} ${trace.unit} short`}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="simlab-stage__panel">
        <h3 className="simlab-stage__heading">
          What it is trying
          {drawn.length > 0 ? (
            <span className="simlab-stage__count">{drawn.length} drawn</span>
          ) : null}
        </h3>
        {drawn.length > 0 ? (
          <div className="simlab-stage__structures">
            {drawn.map((attempt, index) => (
              <Structure
                key={attempt.change}
                svg={attempt.structure as string}
                label={attempt.change}
                /* Newest first, so the one that just arrived draws first and
                   the rest follow it rather than the whole set blinking in. */
                delayMs={index * 70}
              />
            ))}
          </div>
        ) : (
          <p className="simlab-stage__empty">
            Nothing it has tried so far is a molecule, so there is no structure to draw.
          </p>
        )}
      </div>

      <div className="simlab-stage__panel">
        <h3 className="simlab-stage__heading">
          Where it has looked
          <span className="simlab-stage__count">
            {taken} of {archive.cells.length} cells
          </span>
        </h3>
        <ArchiveGrid archive={archive} />
        <p
          className="simlab-stage__ticker"
          key={`${attempts.length}:${inFlight ?? ""}`}
          data-active={running}
        >
          {saying}
        </p>
      </div>
    </section>
  );
};
