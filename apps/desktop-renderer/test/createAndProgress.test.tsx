// Item 7: the create-project journey (home, idea brief, the sample project)
// and the analysis progress screen. Each opens with one obvious action or a
// plain summary; logs and technical detail sit in the shared Details fold.
import { describe, expect, it } from "@jest/globals";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import type { Project } from "../src/App";
import { Home } from "../src/features/home/Home";
import { IdeaBrief } from "../src/features/idea-wizard/IdeaBrief";
import type { DraftState } from "../src/features/idea-wizard/types";
import { AnalysisProgress } from "../src/features/analysis/AnalysisProgress";
import type { ConnectionState } from "../src/lib/connection";
import { findAll, hasClass, kids, render, text, visibleText, type El } from "./html";

const noop = () => undefined;
const asyncNoop = async () => undefined;
const SRC = join(__dirname, "..", "src");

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

const primaries = (root: El) => findAll(root, (x) => x.tag === "button" && hasClass(x, "btn--primary"));
const buttons = (root: El, label: RegExp) => findAll(root, (x) => x.tag === "button" && label.test(text(x)));
const titled = (root: El, term: RegExp) => findAll(root, (x) => term.test(x.attrs.title ?? ""));
const folds = (root: El) => findAll(root, (x) => x.tag === "details" && hasClass(x, "fold"));
const foldNamed = (root: El, label: RegExp) =>
  folds(root).find((d) => {
    const [label_] = findAll(d, (x) => hasClass(x, "fold__label"));
    return label_ !== undefined && label.test(text(label_));
  });

/** Checks a stylesheet uses defined design tokens and no raw sizes. */
const tokenOnly = (sheet: string) => {
  const defined = new Set(
    ["design/tokens.css", "design/theme.css"].flatMap((f) =>
      [...readFileSync(join(SRC, f), "utf8").matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    ),
  );
  const css = readFileSync(join(SRC, sheet), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const used = [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]);
  const raw = [...css.matchAll(/(?<![\w-])(\d*\.?\d+)(px|rem|em)\b/g)].map((m) => m[0]);
  return { used: used.length, undefined: used.filter((name) => !defined.has(name)), raw };
};

// ------------------------------------------------------------------ home

const home = (overrides: Partial<React.ComponentProps<typeof Home>> = {}) =>
  render(
    <Home
      projects={[]}
      summaries={{}}
      loading={false}
      error={null}
      connection={CONNECTIONS.ready}
      onRetry={noop}
      onCreate={asyncNoop}
      onDemo={asyncNoop}
      onOpen={noop}
      onDelete={asyncNoop}
      onOpenSettings={noop}
      {...overrides}
    />,
  );

describe("home: creating an idea", () => {
  it.each(KINDS)("has one primary action, Check this idea, with a %s connection", (kind) => {
    for (const projects of [[], [project]]) {
      const page = home({ connection: CONNECTIONS[kind], projects });
      expect(primaries(page).map(text)).toEqual(["Check this idea"]);
    }
  });

  it("says what happens next, right under the idea box", () => {
    const page = home();
    const [hero] = findAll(page, (x) => hasClass(x, "home__hero"));
    const order = kids(hero!);
    const composer = order.findIndex((x) => hasClass(x, "composer"));
    const next = order.findIndex((x) => hasClass(x, "create__next"));
    expect(next).toBeGreaterThan(composer);
    expect(order.slice(composer + 1, next).every((x) => hasClass(x, "notice"))).toBe(true);
    const line = text(order[next]!);
    expect(line).toMatch(/^Next:/);
    expect(line).toMatch(/review/i);
    expect(line).toMatch(/3–8 minutes/);
  });

  it("keeps the tool names in a tooltip, not in the opening line", () => {
    const page = home();
    expect(visibleText(page)).not.toMatch(/Monte-Carlo|molecular docking|closed-form|symbolic maths|circuit solvers/i);
    expect(titled(page, /Monte-Carlo/).length).toBe(1);
    expect(titled(page, /molecular docking/).length).toBe(1);
  });
});

describe("home: the sample project for a first-time user", () => {
  it.each(KINDS)("offers it beside the idea box with a %s connection", (kind) => {
    const page = home({ connection: CONNECTIONS[kind] });
    const [hero] = findAll(page, (x) => hasClass(x, "home__hero"));
    expect(buttons(hero!, /sample project/i).map(text)).toEqual(["Try the sample project"]);
    expect(buttons(page, /sample/i)).toHaveLength(1);
  });

  it("says what the sample is before it is opened", () => {
    const page = home({ connection: CONNECTIONS.none });
    const [line] = findAll(page, (x) => hasClass(x, "create__sample"));
    expect(line).toBeDefined();
    expect(text(line!)).toMatch(/sample results/i);
    expect(text(line!)).toMatch(/nothing is sent/i);
  });

  it("still offers it from the AI callout once there are ideas", () => {
    const page = home({ connection: CONNECTIONS.none, projects: [project] });
    expect(buttons(page, /sample/i)).toHaveLength(1);
  });
});

describe("home: empty, loading and error states", () => {
  it("says there are no ideas yet, and what to do", () => {
    const page = home();
    const [empty] = findAll(page, (x) => hasClass(x, "create__empty"));
    expect(empty).toBeDefined();
    expect(text(empty!)).toMatch(/No ideas yet/);
    expect(text(empty!)).toMatch(/sample project/);
  });

  it("says it is loading the ideas while they load, with no empty message", () => {
    const page = home({ loading: true });
    const status = findAll(page, (x) => x.attrs.role === "status");
    expect(status.map(text)).toContain("Loading your ideas…");
    expect(findAll(page, (x) => hasClass(x, "create__empty"))).toHaveLength(0);
  });

  it("shows a load error with a way to try again, and no empty message", () => {
    const page = home({ error: "Your projects could not be loaded. Try again." });
    const [alert] = findAll(page, (x) => x.attrs.role === "alert");
    expect(text(alert!)).toContain("Your projects could not be loaded.");
    expect(buttons(alert!, /^Try again$/)).toHaveLength(1);
    expect(findAll(page, (x) => hasClass(x, "create__empty"))).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ brief

const draft = (description: string): DraftState => ({
  title: "Self-watering planter",
  summary: "",
  description,
  constraints: "",
  assumptions: "",
  targetUsers: "",
  environment: "",
});
const IDEA =
  "A self-watering planter for apartment herbs that uses a wicking reservoir and a small moisture sensor to tell you when to refill.";

type BriefProps = React.ComponentProps<typeof IdeaBrief> & { initialDraft?: DraftState };
const brief = (kind: keyof typeof CONNECTIONS, description = IDEA) =>
  render(
    React.createElement(IdeaBrief as React.FC<BriefProps>, {
      project,
      connection: CONNECTIONS[kind],
      onBack: noop,
      onRenamed: noop,
      onStart: noop,
      onUseDemo: asyncNoop,
      onOpenSettings: noop,
      initialDraft: draft(description),
    }),
  );

describe("idea brief", () => {
  it("renders the form, not the loader, from a given draft", () => {
    const page = brief("ready");
    expect(findAll(page, (x) => x.attrs.id === "brief-description")).toHaveLength(1);
  });

  it.each(KINDS)("has one primary action with a %s connection", (kind) => {
    const expected = kind === "none" ? ["Connect an AI"] : ["Start analysis"];
    expect(primaries(brief(kind)).map(text)).toEqual(expected);
  });

  it.each(["ready", "demo"] as const)("says what happens next beside Start, with a %s connection", (kind) => {
    const page = brief(kind);
    const [aside] = findAll(page, (x) => hasClass(x, "brief__start"));
    const [next] = findAll(aside!, (x) => hasClass(x, "create__next"));
    expect(next).toBeDefined();
    expect(text(next!)).toMatch(/^Next:/);
    expect(text(next!)).toMatch(/step by step/);
  });

  it("tells the user what to add when the idea is empty", () => {
    const page = brief("ready", "");
    const [empty] = findAll(page, (x) => hasClass(x, "create__empty"));
    expect(empty).toBeDefined();
    expect(text(empty!)).toMatch(/Add a couple of sentences/);
    expect(findAll(brief("ready"), (x) => hasClass(x, "create__empty"))).toHaveLength(0);
  });

  it("keeps demo mode one click away when no AI is connected", () => {
    expect(buttons(brief("none"), /Use demo mode instead/)).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ progress

const STEP_IDS = ["parse", "evidence", "technical", "novelty", "modelling", "realworld", "scoring", "review", "prototype", "cad", "simulation"];
const states = (completed: number, current: "running" | "failed" | "completed" | "pending" = "running") =>
  Object.fromEntries(
    STEP_IDS.map((id, index) => [id, index < completed ? "completed" : index === completed ? current : "pending"]),
  );
const LOG = [
  { timestamp: "2026-12-17T10:00:00.000Z", stage: "parse", status: "completed", message: "Parsed idea into structured brief (schema v3)." },
  { timestamp: "2026-12-17T10:01:00.000Z", stage: "evidence", status: "completed", message: "Retrieved 14 evidence hits via SerpAPI." },
];

type RunSeed = {
  jobStatus?: string;
  stageStates?: Record<string, string>;
  logEntries?: typeof LOG;
  error?: string | null;
  startedAt?: number;
  now?: number;
  mockMode?: boolean;
};
type ProgressProps = React.ComponentProps<typeof AnalysisProgress> & { initialRun?: RunSeed };
const progress = (initialRun?: RunSeed) =>
  render(
    React.createElement(AnalysisProgress as React.FC<ProgressProps>, {
      projectId: "p-planter",
      projectName: "Self-watering planter",
      onBack: noop,
      onComplete: noop,
      onViewResult: noop,
      onEditIdea: noop,
      onOpenSettings: noop,
      initialRun,
    }),
  );
const running = (extra: RunSeed = {}) =>
  progress({ jobStatus: "running", stageStates: states(2), logEntries: LOG, startedAt: 0, now: 120_000, ...extra });
const summary = (page: El) => findAll(page, (x) => hasClass(x, "run-now"))[0];

describe("progress: a plain summary first", () => {
  it("opens with the summary, straight after the page heading", () => {
    for (const page of [progress(), running(), progress({ jobStatus: "failed", stageStates: states(3, "failed"), error: "x" })]) {
      const [section] = findAll(page, (x) => x.tag === "section" && hasClass(x, "run"));
      const order = kids(section!);
      expect(hasClass(order[0]!, "page-head")).toBe(true);
      expect(hasClass(order[1]!, "run-now")).toBe(true);
    }
  });

  it("says what is happening now, the percent done and the time left", () => {
    const now = text(summary(running())!);
    expect(now).toContain("Now: Checking whether it can be built");
    expect(now).toContain("18% done");
    expect(now).toContain("About 9 min left");
  });

  it("says what to do if it is slow", () => {
    const now = text(summary(running())!);
    expect(now).toMatch(/keeps running if you leave/i);
    expect(now).toMatch(/10 minutes/);
    expect(now).toMatch(/stop it and try again/i);
  });

  it("gives a typical time before the first step finishes", () => {
    const now = text(summary(progress())!);
    expect(now).toContain("Getting ready to start");
    expect(now).toContain("0% done");
    expect(now).toContain("Usually 3–8 minutes in all");
  });

  it("says a demo run takes seconds", () => {
    const now = text(summary(running({ mockMode: true }))!);
    expect(now).toContain("A few seconds left");
    expect(now).not.toMatch(/3–8 minutes/);
  });

  it("says where it stopped and what to do when it fails", () => {
    const page = progress({
      jobStatus: "failed",
      stageStates: states(3, "failed"),
      error: "OpenAI 429: insufficient_quota (request id req_abc123)",
    });
    const now = text(summary(page)!);
    expect(now).toContain("Stopped at step 4 of 11: Comparing against existing work");
    expect(now).toMatch(/what to do is just below/i);
    expect(visibleText(page)).toMatch(/usage limit or credit has run out/);
    expect(buttons(page, /^Try again$/)).toHaveLength(1);
  });

  it("keeps the progress bar in the summary, as a labelled progressbar", () => {
    const bars = findAll(running(), (x) => x.attrs.role === "progressbar");
    expect(bars).toHaveLength(1);
    expect(findAll(summary(running())!, (x) => x.attrs.role === "progressbar")).toHaveLength(1);
    expect(bars[0]!.attrs["aria-valuetext"]).toBe("2 of 11 steps finished");
  });

  it("shows 100% once finished", () => {
    const page = progress({ jobStatus: "completed", stageStates: states(11, "completed"), startedAt: 0, now: 300_000 });
    expect(text(summary(page)!)).toContain("100% done");
    expect(text(summary(page)!)).toContain("Finished");
  });
});

describe("progress: logs and technical detail in the shared Details, collapsed", () => {
  it("puts every step in a closed fold named for the steps", () => {
    const page = running();
    const fold = foldNamed(page, /^All steps$/);
    expect(fold).toBeDefined();
    expect("open" in fold!.attrs).toBe(false);
    expect(findAll(fold!, (x) => hasClass(x, "run__stage"))).toHaveLength(11);
    expect(findAll(page, (x) => hasClass(x, "run__stage"))).toHaveLength(11);
  });

  it("puts the activity log in a closed fold, hidden until opened", () => {
    const page = running();
    const fold = foldNamed(page, /^Activity log$/);
    expect(fold).toBeDefined();
    expect("open" in fold!.attrs).toBe(false);
    expect(text(fold!)).toContain("Retrieved 14 evidence hits via SerpAPI.");
    expect(visibleText(page)).not.toContain("SerpAPI");
  });

  it("puts the raw error in a closed fold, with the plain advice outside it", () => {
    const page = progress({
      jobStatus: "failed",
      stageStates: states(3, "failed"),
      error: "OpenAI 429: insufficient_quota (request id req_abc123)",
    });
    const fold = foldNamed(page, /^Technical detail$/);
    expect(fold).toBeDefined();
    expect("open" in fold!.attrs).toBe(false);
    expect(text(fold!)).toContain("req_abc123");
    expect(visibleText(page)).not.toContain("req_abc123");
  });

  it("puts the prototype files in a closed fold once finished", () => {
    const page = progress({ jobStatus: "completed", stageStates: states(11, "completed") });
    const fold = foldNamed(page, /^Prototype files and exports$/);
    expect(fold).toBeDefined();
    expect("open" in fold!.attrs).toBe(false);
  });

  it("uses the shared Details rather than its own disclosure buttons", () => {
    const source = readFileSync(join(SRC, "features", "analysis", "AnalysisProgress.tsx"), "utf8");
    expect(source).toMatch(/import \{ Details \} from "\.\.\/common\/Details"/);
    expect(source).not.toMatch(/className="disclosure"/);
  });
});

describe("progress: stop and retry still offered", () => {
  it("offers Stop analysis while running", () => {
    expect(buttons(running(), /^Stop analysis$/)).toHaveLength(1);
  });

  it("offers Start again once stopped", () => {
    const page = progress({ jobStatus: "cancelled", stageStates: states(3, "pending") });
    expect(buttons(page, /^Start again$/)).toHaveLength(1);
    expect(text(summary(page)!)).toContain("Stopped");
  });
});

describe("the new styles use the design tokens", () => {
  it.each(["features/home/create-flow.css", "features/analysis/run-summary.css"])("%s uses only defined tokens and no raw sizes", (sheet) => {
    expect(existsSync(join(SRC, sheet))).toBe(true);
    const result = tokenOnly(sheet);
    expect(result.used).toBeGreaterThan(0);
    expect(result.undefined).toEqual([]);
    expect(result.raw).toEqual([]);
  });
});
