// Create flow and progress, second review: the scenario view says what is
// happening in plain words and keeps its readouts and log in the shared
// Details; Home offers the sample once, quietly, and fewer buttons compete
// with "Check this idea"; scenario runs get honest step and time wording.
import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import type { Project } from "../src/App";
import { AnalysisProgress } from "../src/features/analysis/AnalysisProgress";
import { SimulationVisual } from "../src/features/analysis/SimulationVisual";
import * as runSummary from "../src/features/analysis/runSummary";
import { Home } from "../src/features/home/Home";
import type { ConnectionState } from "../src/lib/connection";
import { findAll, hasClass, render, text, visibleText, type El } from "./html";

const SRC = join(__dirname, "..", "src");
const noop = () => undefined;
const asyncNoop = async () => undefined;

const folds = (root: El) => findAll(root, (x) => x.tag === "details" && hasClass(x, "fold"));
const foldNamed = (root: El, label: RegExp) =>
  folds(root).find((d) => {
    const [name] = findAll(d, (x) => hasClass(x, "fold__label"));
    return name !== undefined && label.test(text(name));
  });

// ------------------------------------------------------------ SimulationVisual

type SimProps = React.ComponentProps<typeof SimulationVisual>;
const LOGS = [
  { message: "Simulation testing Seed A: cost under volume pricing (1/3)" },
  { message: "LLM returned schema v2 payload; 1,204 tokens" },
  { message: "Simulation testing Seed B: materials (2/3)" },
];
const IMAGES = [
  { id: "i1", src: "media://a.png", label: "Planter, side view" },
  { id: "i2", src: "media://b.png", label: "Planter, top view" },
];
const sim = (props: Partial<SimProps> = {}) =>
  render(
    <SimulationVisual
      active
      images={IMAGES}
      activeImageId="i1"
      onSelectImage={noop}
      telemetry={{ attempts: 2, bestViability: 64, focus: "cost under volume pricing", status: "running" }}
      networkStatus="unknown"
      logEntries={LOGS}
      {...props}
    />,
  );

describe("scenario view: the current stage in plain words", () => {
  it("opens with a plain line on what is happening now", () => {
    const page = sim();
    const [now] = findAll(page, (x) => hasClass(x, "sim-visual__now"));
    expect(now).toBeDefined();
    expect(text(now!)).toBe("Now: exploring scenarios. Tried 2 so far; the best scores 64%. Looking at: cost under volume pricing.");
    expect(now!.attrs.role).toBe("status");
  });

  it("says when it is getting the first scenario ready, and when it is paused", () => {
    const first = sim({ telemetry: { attempts: 0, bestViability: null, focus: null, status: "queued" } });
    expect(text(findAll(first, (x) => hasClass(x, "sim-visual__now"))[0]!)).toBe("Now: exploring scenarios. Getting the first one ready.");
    const paused = sim({ active: false });
    expect(text(findAll(paused, (x) => hasClass(x, "sim-visual__now"))[0]!)).toBe("Scenarios aren't running right now. The page above shows where the run is.");
  });

  it("shows no technical readout names in plain sight", () => {
    const shown = visibleText(sim());
    for (const term of [
      "Best viability", "Active synthesis", "synthetic", "OpenAI", "NODE COUNT", "SCAN RATE", "CORE STATUS",
      "Protocol lanes", "Compound rack", "Specimen wave", "Experiment console", "Rendering feasibility map",
      "kPa", "Synthesizing", "Concept render", "FEASIBILITY SIMULATION STREAM",
    ]) {
      expect(shown).not.toContain(term);
    }
  });

  it("names the readouts plainly, with the technical names in tooltips", () => {
    const page = sim();
    const card = (title: string) => findAll(page, (x) => x.attrs.title === title)[0];
    expect(card("Attempts") && text(card("Attempts")!)).toBe("Tried");
    expect(card("Best viability") && text(card("Best viability")!)).toBe("Best score");
    expect(card("Current focus") && text(card("Current focus")!)).toBe("Looking at");
    const [heading] = findAll(page, (x) => x.tag === "h3");
    expect(text(heading!)).toBe("Exploring scenarios");
    expect(heading!.attrs.title).toBe("Rendering feasibility map");
    const [footer] = findAll(page, (x) => hasClass(x, "sim-visual__footer"));
    expect(footer!.attrs.title).toBe("AI is generating a synthetic simulation snapshot.");
  });

  it("keeps the live readouts in a closed Details", () => {
    const page = sim();
    const readouts = foldNamed(page, /^Live readouts$/);
    expect(readouts).toBeDefined();
    expect(readouts!.attrs.open).toBeUndefined();
    const inside = text(readouts!);
    for (const term of ["Experiment console", "Protocol lanes", "Compound rack", "Specimen wave", "OpenAI", "UNKNOWN", "Signal"]) {
      expect(inside).toContain(term);
    }
  });

  it("keeps the log in a closed Details, and nowhere else", () => {
    const page = sim({ logEntries: LOGS });
    const log = foldNamed(page, /^Recent activity$/);
    expect(log).toBeDefined();
    expect(log!.attrs.open).toBeUndefined();
    for (const entry of LOGS) expect(text(log!)).toContain(entry.message);
    const shown = visibleText(page);
    for (const entry of LOGS) expect(shown).not.toContain(entry.message);
    // Not in the canvas overlay either, whatever the camera setting.
    const source = readFileSync(join(SRC, "features/analysis/SimulationVisual.tsx"), "utf8");
    expect(source).not.toMatch(/\{logMessage\}|\$\{logMessage\}/);
  });

  it("uses the shared Details component", () => {
    const source = readFileSync(join(SRC, "features/analysis/SimulationVisual.tsx"), "utf8");
    expect(source).toMatch(/import \{ Details \} from "\.\.\/common\/Details";/);
  });

  describe("props and behaviour unchanged", () => {
    it("takes the same props", () => {
      const source = readFileSync(join(SRC, "features/analysis/SimulationVisual.tsx"), "utf8");
      const block = source.match(/type SimulationVisualProps = \{[\s\S]*?\n\};/)?.[0];
      expect(block).toBe(`type SimulationVisualProps = {
  active: boolean;
  canvasRef?: React.MutableRefObject<HTMLCanvasElement | null>;
  images?: { id: string; src: string; label: string }[];
  activeImageId?: string | null;
  onSelectImage?: (id: string) => void;
  imageLoading?: boolean;
  telemetry?: {
    attempts: number;
    bestViability: number | null;
    focus: string | null;
    status: string;
  };
  networkStatus?: "online" | "offline" | "unknown";
  logEntries?: { message: string }[];
};`);
    });

    it("still shows the image, the picker, the canvas and the three toggles", () => {
      const page = sim();
      expect(findAll(page, (x) => x.tag === "canvas")).toHaveLength(1);
      expect(findAll(page, (x) => x.tag === "img").map((x) => x.attrs.alt)).toEqual([
        "Planter, side view", "Planter, side view", "Planter, top view",
      ]);
      expect(findAll(page, (x) => hasClass(x, "sim-visual__thumb"))).toHaveLength(2);
      expect(findAll(page, (x) => hasClass(x, "sim-visual__toggle")).map(text)).toEqual(["Audio pulse", "Cinematic", "Lab camera"]);
      expect(findAll(page, (x) => hasClass(x, "sim-visual__status")).map(text)).toEqual(["Live"]);
    });

    it("still says when the image is being made", () => {
      const shown = visibleText(sim({ images: [], imageLoading: true }));
      expect(shown).toContain("Making the image");
      expect(shown).toContain("Generating");
    });
  });
});

// ------------------------------------------------------------ Home

const CONNECTIONS: Record<"ready" | "demo" | "none", ConnectionState> = {
  ready: { kind: "ready", label: "OpenAI connected", detail: "Analyses use your OpenAI account." },
  demo: { kind: "demo", label: "Demo mode", detail: "Analyses use built-in sample results." },
  none: { kind: "none", label: "Not connected", detail: "Connect an AI to analyse your own ideas." },
};
const KINDS = Object.keys(CONNECTIONS) as (keyof typeof CONNECTIONS)[];
const project: Project = {
  id: "p-planter",
  name: "Self-watering planter",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: "2026-12-10T14:00:00.000Z",
  lastRunAt: null,
};
const home = (kind: keyof typeof CONNECTIONS, error: string | null = null, projects: Project[] = []) =>
  render(
    <Home
      projects={projects}
      summaries={{}}
      loading={false}
      error={error}
      connection={CONNECTIONS[kind]}
      onRetry={noop}
      onCreate={asyncNoop}
      onDemo={asyncNoop}
      onOpen={noop}
      onDelete={asyncNoop}
      onOpenSettings={noop}
    />,
  );
/** Calls to action: every button except the example-idea chips. */
const actions = (root: El) => findAll(root, (x) => x.tag === "button" && !hasClass(x, "chip"));
const sampleButtons = (root: El) => actions(root).filter((x) => /sample/i.test(text(x)));
/**
 * Buttons on Home with no ideas yet at e26bd9b, before this work (counted
 * with the review's probe on a copy of that commit, chips excluded):
 * the primary, the sample, "Connect an AI" for demo/none, "Try again" on error.
 */
const BEFORE: Record<string, number> = {
  "ready/empty": 2, "ready/error": 3,
  "demo/empty": 3, "demo/error": 4,
  "none/empty": 3, "none/error": 4,
};

describe("home: the sample offered once, quietly", () => {
  it.each(KINDS)("with no ideas and a %s connection, shows it once, in the first-run box, as a ghost button", (kind) => {
    const page = home(kind);
    const samples = sampleButtons(page);
    expect(samples.map(text)).toEqual(["Try the sample project"]);
    expect(hasClass(samples[0]!, "btn--ghost")).toBe(true);
    expect(hasClass(samples[0]!, "btn--secondary")).toBe(false);
    const [box] = findAll(page, (x) => hasClass(x, "create__sample"));
    expect(sampleButtons(box!)).toHaveLength(1);
  });

  const STATES: [keyof typeof CONNECTIONS, "empty" | "error"][] = KINDS.flatMap((k) => [[k, "empty"], [k, "error"]] as [keyof typeof CONNECTIONS, "empty" | "error"][]);
  it.each(STATES)(
    "with a %s connection, the %s state has only Check this idea as primary",
    (kind, state) => {
      const page = home(kind, state === "error" ? "Couldn't load your ideas." : null);
      expect(actions(page).filter((x) => hasClass(x, "btn--primary")).map(text)).toEqual(["Check this idea"]);
      expect(actions(page).filter((x) => hasClass(x, "btn--secondary")).map(text)).toEqual(kind === "ready" ? [] : ["Connect an AI"]);
    },
  );

  it.each(KINDS)("with a %s connection, the error state has fewer buttons than before", (kind) => {
    expect(actions(home(kind, "Couldn't load your ideas.")).length).toBeLessThan(BEFORE[`${kind}/error`]!);
  });

  it.each(KINDS)("with a %s connection, the empty state has no more buttons than before", (kind) => {
    expect(actions(home(kind)).length).toBeLessThanOrEqual(BEFORE[`${kind}/empty`]!);
  });

  it.each(KINDS)("hides the first-run box and How it works when the ideas fail to load (%s)", (kind) => {
    const page = home(kind, "Couldn't load your ideas.");
    expect(findAll(page, (x) => hasClass(x, "create__sample"))).toHaveLength(0);
    expect(findAll(page, (x) => hasClass(x, "home__how"))).toHaveLength(0);
    expect(sampleButtons(page)).toHaveLength(0);
    expect(actions(page).map(text)).toContain("Try again");
  });

  it("still offers the sample from the AI callout once there are ideas", () => {
    expect(sampleButtons(home("none", null, [project]))).toHaveLength(1);
  });
});

// ------------------------------------------------------------ scenario-run wording

type ProgressProps = React.ComponentProps<typeof AnalysisProgress> & {
  initialRun?: { jobStatus?: string; stageStates?: Record<string, string>; startedAt?: number; now?: number };
};
const scenarioRun = (jobStatus: string, state: string) =>
  render(
    React.createElement(AnalysisProgress as React.FC<ProgressProps>, {
      projectId: "p-planter",
      projectName: "Self-watering planter",
      mode: "simulation",
      onBack: noop,
      onComplete: noop,
      onViewResult: noop,
      initialRun: { jobStatus, stageStates: { simulation: state }, startedAt: 0, now: 30_000 },
    }),
  );

describe("progress: scenario runs worded for one step", () => {
  it("gives an honest time line, not the full analysis's 3–8 minutes", () => {
    const now = text(findAll(scenarioRun("running", "running"), (x) => hasClass(x, "run-now"))[0]!);
    expect(now).toContain("Time left depends on how many scenarios it tries");
    expect(now).not.toMatch(/3–8 minutes/);
  });

  it("works it out in the pure summary too", () => {
    const run = runSummary.summariseRun({
      jobStatus: "queued", stages: [{ id: "simulation", label: "Exploring scenarios" }], stageStates: {},
      completedCount: 0, elapsedMs: 0, demo: false, scenario: true,
    } as Parameters<typeof runSummary.summariseRun>[0]);
    expect(run.timeLeft).toBe("Time left depends on how many scenarios it tries");
  });

  it("does not say 'All 1 steps finished'", () => {
    const page = scenarioRun("completed", "completed");
    const shown = text(page);
    expect(shown).not.toMatch(/All 1 steps|1 of 1 steps/);
    const steps = foldNamed(page, /^All steps$/);
    expect(text(findAll(steps!, (x) => hasClass(x, "fold__hint"))[0]!)).toBe("Finished");
    expect(findAll(page, (x) => x.attrs.role === "progressbar")[0]!.attrs["aria-valuetext"]).toBe("1 of 1 step finished");
  });

  it("keeps the analysis wording for eleven steps", () => {
    const stages = Array.from({ length: 11 }, (_, i) => ({ id: `s${i}`, label: `Step ${i}` }));
    const run = runSummary.summariseRun({ jobStatus: "queued", stages, stageStates: {}, completedCount: 0, elapsedMs: 0, demo: false });
    expect(run.timeLeft).toBe("Usually 3–8 minutes in all");
  });
});

// ------------------------------------------------------------ idea brief wording

describe("idea brief: no 'build' in the unavailable message", () => {
  it("says the analysis isn't available in this version", () => {
    const source = readFileSync(join(SRC, "features/idea-wizard/IdeaBrief.tsx"), "utf8");
    expect(source).toContain('setError("Analysis isn\'t available in this version.");');
    expect(source).not.toContain("Analysis is unavailable in this build.");
  });
});
