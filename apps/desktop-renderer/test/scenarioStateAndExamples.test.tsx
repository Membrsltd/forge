// Create flow and progress, third review: the scenario view never says
// "paused" (no run is ever paused), a failed or stopped scenario run gets
// its own heading, the scenario focus loses its "(n/m)" counter, and Home
// shows two example ideas with the other two in a closed "More examples".
import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { AnalysisProgress } from "../src/features/analysis/AnalysisProgress";
import { SimulationVisual } from "../src/features/analysis/SimulationVisual";
import { Home } from "../src/features/home/Home";
import type { ConnectionState } from "../src/lib/connection";
import { findAll, hasClass, kids, render, text, visibleText, type El } from "./html";

const SRC = join(__dirname, "..", "src");
const noop = () => undefined;
const asyncNoop = async () => undefined;

// ------------------------------------------------------------ scenario heading

type ProgressProps = React.ComponentProps<typeof AnalysisProgress> & {
  initialRun?: { jobStatus?: string; stageStates?: Record<string, string>; error?: string | null; startedAt?: number; now?: number };
};
const scenarioRun = (jobStatus: string, state: string, error: string | null = null) =>
  render(
    React.createElement(AnalysisProgress as React.FC<ProgressProps>, {
      projectId: "p-planter",
      projectName: "Self-watering planter",
      mode: "simulation",
      onBack: noop,
      onComplete: noop,
      onViewResult: noop,
      initialRun: { jobStatus, stageStates: { simulation: state }, error, startedAt: 0, now: 30_000 },
    }),
  );
const h1 = (page: El) => text(findAll(page, (x) => x.tag === "h1")[0]!);

describe("progress: the scenario run's heading follows the run", () => {
  it("says the scenario run could not finish when it fails", () => {
    expect(h1(scenarioRun("failed", "failed", "Simulation request timed out"))).toBe("The scenario run could not finish");
  });

  it("says the scenario run stopped when it is stopped", () => {
    const page = scenarioRun("cancelled", "cancelled");
    expect(h1(page)).toBe("Scenario run stopped");
    expect(visibleText(page)).toContain("You stopped this scenario run.");
    expect(visibleText(page)).not.toContain("You stopped this analysis.");
  });

  it("keeps the running and finished headings", () => {
    expect(h1(scenarioRun("running", "running"))).toBe("Exploring scenarios");
    expect(h1(scenarioRun("completed", "completed"))).toBe("Scenario run finished");
  });

  it("keeps the analysis wording for a stopped analysis", () => {
    const page = render(
      React.createElement(AnalysisProgress as React.FC<ProgressProps>, {
        projectId: "p", onBack: noop, onComplete: noop,
        initialRun: { jobStatus: "cancelled", stageStates: { parse: "completed" }, startedAt: 0, now: 1 },
      }),
    );
    expect(h1(page)).toBe("Analysis stopped");
    expect(visibleText(page)).toContain("You stopped this analysis.");
  });
});

// ------------------------------------------------------------ scenario view

type SimProps = React.ComponentProps<typeof SimulationVisual>;
const FOCUS = "Mechanism path: Validate the core mechanism in real-world conditions. (3/5)";
const sim = (props: Partial<SimProps> = {}) =>
  render(
    <SimulationVisual
      active
      telemetry={{ attempts: 3, bestViability: 64, focus: FOCUS, status: "running" }}
      {...props}
    />,
  );

describe("scenario view: 'paused' only when a run is actually paused", () => {
  // The app has no paused state: when the view is not active the run is
  // queued, finished, failed or stopped, and the page above says which.
  it("never says paused when it is not running", () => {
    const shown = visibleText(sim({ active: false }));
    expect(shown).not.toMatch(/paus/i);
    expect(shown).not.toMatch(/pick up again|resume/i);
    expect(text(findAll(sim({ active: false }), (x) => hasClass(x, "sim-visual__now"))[0]!)).toBe(
      "Scenarios aren't running right now. The page above shows where the run is.",
    );
    expect(findAll(sim({ active: false }), (x) => hasClass(x, "sim-visual__status")).map(text)).toEqual(["Not running"]);
  });

  it("still says Live while a run is in progress", () => {
    expect(findAll(sim(), (x) => hasClass(x, "sim-visual__status")).map(text)).toEqual(["Live"]);
  });

  it("does not offer a paused heading either", () => {
    const [heading] = findAll(sim({ active: false }), (x) => x.tag === "h3");
    expect(text(heading!)).toBe("Scenarios not running");
  });
});

describe("scenario view: no '(n/m)' counter in the focus", () => {
  it("drops the counter from the status line", () => {
    const [now] = findAll(sim(), (x) => hasClass(x, "sim-visual__now"));
    expect(text(now!)).toBe(
      "Now: exploring scenarios. Tried 3 so far; the best scores 64%. Looking at: Mechanism path: Validate the core mechanism in real-world conditions.",
    );
  });

  it("drops it from the Looking at card", () => {
    const page = sim();
    const [card] = findAll(page, (x) => hasClass(x, "sim-visual__telemetry-card--wide"));
    expect(text(card!)).toBe("Looking at Mechanism path: Validate the core mechanism in real-world conditions");
    expect(visibleText(page)).not.toMatch(/\(\d+\/\d+\)/);
  });

  it("leaves focus text without a counter as it is", () => {
    const [card] = findAll(sim({ telemetry: { attempts: 1, bestViability: null, focus: "cost under volume pricing", status: "running" } }), (x) =>
      hasClass(x, "sim-visual__telemetry-card--wide"),
    );
    expect(text(card!)).toBe("Looking at cost under volume pricing");
  });

  it("keeps the props unchanged", () => {
    const source = readFileSync(join(SRC, "features/analysis/SimulationVisual.tsx"), "utf8");
    expect(source).toContain(`  networkStatus?: "online" | "offline" | "unknown";
  logEntries?: { message: string }[];
};`);
    expect(source.match(/type SimulationVisualProps = \{[\s\S]*?\n\};/)?.[0].split("\n")).toHaveLength(16);
  });
});

// ------------------------------------------------------------ Home examples

const CONNECTIONS: Record<"ready" | "demo" | "none", ConnectionState> = {
  ready: { kind: "ready", label: "OpenAI connected", detail: "Analyses use your OpenAI account." },
  demo: { kind: "demo", label: "Demo mode", detail: "Analyses use built-in sample results." },
  none: { kind: "none", label: "Not connected", detail: "Connect an AI to analyse your own ideas." },
};
const KINDS = Object.keys(CONNECTIONS) as (keyof typeof CONNECTIONS)[];
const home = (kind: keyof typeof CONNECTIONS) =>
  render(
    <Home
      projects={[]}
      summaries={{}}
      loading={false}
      error={null}
      connection={CONNECTIONS[kind]}
      onRetry={noop}
      onCreate={asyncNoop}
      onDemo={asyncNoop}
      onOpen={noop}
      onDelete={asyncNoop}
      onOpenSettings={noop}
    />,
  );

/** Buttons a reader can see: everything except what sits inside a closed <details>. */
const visibleButtons = (n: El): El[] =>
  kids(n).flatMap((c) => {
    if (c.tag === "details" && !("open" in c.attrs)) {
      return kids(c).filter((k) => k.tag === "summary").flatMap(visibleButtons);
    }
    return [...(c.tag === "button" ? [c] : []), ...visibleButtons(c)];
  });
/**
 * Visible buttons on Home with no ideas at e26bd9b, counted with the review's
 * probe on a copy of that commit: the primary, the sample, the four example
 * chips, and "Connect an AI" for demo and none.
 */
const BEFORE: Record<keyof typeof CONNECTIONS, number> = { ready: 6, demo: 7, none: 7 };
const EXAMPLE_LABELS = ["Self-watering planter", "Bike indicator gloves", "Cold-chain sensor", "Foldable kayak dock"];

describe("home: two examples shown, two more in a closed Details", () => {
  it.each(KINDS)("with no ideas and a %s connection, shows fewer buttons than before", (kind) => {
    expect(visibleButtons(home(kind)).length).toBeLessThan(BEFORE[kind]);
  });

  it.each(KINDS)("with a %s connection, shows two example chips", (kind) => {
    const chips = visibleButtons(home(kind)).filter((x) => hasClass(x, "chip"));
    expect(chips.map(text)).toEqual(EXAMPLE_LABELS.slice(0, 2));
  });

  it("keeps the other two in a closed 'More examples' Details, so all four can be reached", () => {
    const page = home("ready");
    const more = findAll(page, (x) => x.tag === "details" && hasClass(x, "fold")).find((d) =>
      findAll(d, (x) => hasClass(x, "fold__label")).some((l) => text(l) === "More examples"),
    );
    expect(more).toBeDefined();
    expect(more!.attrs.open).toBeUndefined();
    expect(findAll(more!, (x) => hasClass(x, "chip")).map(text)).toEqual(EXAMPLE_LABELS.slice(2));
    expect(findAll(page, (x) => hasClass(x, "chip")).map(text)).toEqual(EXAMPLE_LABELS);
  });

  it.each(KINDS)("keeps the sample as one ghost button and Check this idea as the only primary (%s)", (kind) => {
    const page = home(kind);
    const shown = visibleButtons(page);
    expect(shown.filter((x) => hasClass(x, "btn--primary")).map(text)).toEqual(["Check this idea"]);
    const samples = shown.filter((x) => /sample/i.test(text(x)));
    expect(samples).toHaveLength(1);
    expect(hasClass(samples[0]!, "btn--ghost")).toBe(true);
  });

  it("gives every example chip the same handler, hidden or not", () => {
    const source = readFileSync(join(SRC, "features/home/Home.tsx"), "utf8");
    expect(source).toMatch(/const exampleChip = \(example/);
    expect(source.match(/exampleChip\)/g)?.length).toBe(2);
  });
});
