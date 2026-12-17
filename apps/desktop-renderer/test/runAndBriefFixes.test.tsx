// Item 7, review fixes: the progress summary after the last step and after a
// failed step, a plain "add your key" note and a demo-switch error on the
// idea brief, no autosave after a failed load, a message when Stop fails,
// and plain failure advice with the technical version in a tooltip.
import { describe, expect, it } from "@jest/globals";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import type { Project } from "../src/App";
import { AnalysisProgress } from "../src/features/analysis/AnalysisProgress";
import { summariseRun } from "../src/features/analysis/runSummary";
import { IdeaBrief } from "../src/features/idea-wizard/IdeaBrief";
import type { DraftState } from "../src/features/idea-wizard/types";
import type { ConnectionState } from "../src/lib/connection";
import { findAll, hasClass, render, text, visibleText, type El } from "./html";

const SRC = join(__dirname, "..", "src");
const noop = () => undefined;
const asyncNoop = async () => undefined;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const load = <T,>(file: string): T => (existsSync(join(SRC, file)) ? (require(join(SRC, file)) as T) : ({} as T));

const STEP_IDS = ["parse", "evidence", "technical", "novelty", "modelling", "realworld", "scoring", "review", "prototype", "cad", "simulation"];
const allDone = () => Object.fromEntries(STEP_IDS.map((id) => [id, "completed"]));

type RunSeed = {
  jobStatus?: string;
  stageStates?: Record<string, string>;
  error?: string | null;
  startedAt?: number;
  now?: number;
  mockMode?: boolean;
  cancelError?: string | null;
};
type ProgressProps = React.ComponentProps<typeof AnalysisProgress> & { initialRun?: RunSeed };
const progress = (initialRun: RunSeed, mode: "analysis" | "simulation" = "analysis") =>
  render(
    React.createElement(AnalysisProgress as React.FC<ProgressProps>, {
      projectId: "p-planter",
      projectName: "Self-watering planter",
      mode,
      onBack: noop,
      onComplete: noop,
      onViewResult: noop,
      onEditIdea: noop,
      onOpenSettings: noop,
      initialRun: { startedAt: 0, now: 420_000, ...initialRun },
    }),
  );
const summary = (page: El) => text(findAll(page, (x) => hasClass(x, "run-now"))[0]!);
const bar = (page: El) => findAll(page, (x) => x.attrs.role === "progressbar")[0]!;

// ------------------------------------------------------------ gap 1

describe("progress: all steps done but the job still running", () => {
  it("says it is saving the result, at 100%, with no time left", () => {
    const page = progress({ jobStatus: "running", stageStates: allDone() });
    const now = summary(page);
    expect(now).toContain("Now: Saving the result");
    expect(now).toContain("100% done");
    expect(now).not.toMatch(/Getting ready to start/);
    expect(now).not.toMatch(/left/);
    expect(findAll(page, (x) => hasClass(x, "run-now__left"))).toHaveLength(0);
  });

  it("gives the same from the pure summary", () => {
    const stages = STEP_IDS.map((id) => ({ id, label: id }));
    const run = summariseRun({ jobStatus: "running", stages, stageStates: allDone(), completedCount: 11, elapsedMs: 400_000, demo: false });
    expect(run).toMatchObject({ now: "Now: Saving the result", percent: 100, timeLeft: "" });
  });

  it("still says it is getting ready before any step starts", () => {
    const now = summary(progress({ jobStatus: "queued", stageStates: {} , now: 5_000 }));
    expect(now).toContain("Getting ready to start");
    expect(now).toContain("0% done");
  });
});

// ------------------------------------------------------------ gap 2

describe("progress: a failed step is not counted as done", () => {
  it("shows 0% when the only scenario step fails", () => {
    const page = progress({ jobStatus: "failed", stageStates: { simulation: "failed" }, error: "Simulation engine timed out" }, "simulation");
    expect(summary(page)).toContain("Stopped at step 1 of 1: Exploring scenarios");
    expect(summary(page)).toContain("0% done");
    expect(bar(page).attrs["aria-valuenow"]).toBe("0");
  });

  it("counts only completed and skipped steps in a failed analysis", () => {
    const stageStates = Object.fromEntries(
      STEP_IDS.map((id, i) => [id, i < 2 ? "completed" : i === 2 ? "skipped" : i === 3 ? "failed" : "pending"]),
    );
    const page = progress({ jobStatus: "failed", stageStates, error: "boom" });
    // 3 of 11 (two completed, one skipped), not 4 with the failed one.
    expect(summary(page)).toContain("27% done");
    expect(bar(page).attrs["aria-valuenow"]).toBe("3");
    expect(summary(page)).toContain("Stopped at step 4 of 11");
  });
});

// ------------------------------------------------------------ Stop fails

describe("progress: a message when Stop fails", () => {
  type Actions = { stopRun?: (cancel: ((id: string) => Promise<unknown>) | undefined, jobId: string | null) => Promise<string | null> };
  const { stopRun } = load<Actions>("features/analysis/runActions.ts");

  it("returns a plain message when stopping is refused, and none when it works", async () => {
    expect(typeof stopRun).toBe("function");
    await expect(stopRun!(async () => { throw new Error("IPC: job not found"); }, "job-1")).resolves.toBe("Couldn't stop the run. Try again.");
    await expect(stopRun!(undefined, "job-1")).resolves.toBe("Stopping isn't available here.");
    const calls: string[] = [];
    await expect(stopRun!(async (id) => { calls.push(id); }, "job-1")).resolves.toBeNull();
    expect(calls).toEqual(["job-1"]);
  });

  it("shows that message in the summary while the run carries on", () => {
    const page = progress({ jobStatus: "running", stageStates: { parse: "completed", evidence: "running" }, cancelError: "Couldn't stop the run. Try again." });
    const [alert] = findAll(page, (x) => hasClass(x, "run-now") ).flatMap((s) => findAll(s, (x) => x.attrs.role === "alert"));
    expect(alert && text(alert)).toBe("Couldn't stop the run. Try again.");
    expect(findAll(page, (x) => x.tag === "button" && /Stop analysis/.test(text(x)))).toHaveLength(1);
  });

  it("is wired to the Stop button", () => {
    const source = readFileSync(join(SRC, "features/analysis/AnalysisProgress.tsx"), "utf8");
    expect(source).toMatch(/stopRun\(/);
  });
});

// ------------------------------------------------------------ failure advice

describe("progress: failure advice in plain words, technical version in a tooltip", () => {
  const CASES: [string, RegExp][] = [
    ["OpenAI 401: Incorrect API key provided: sk-…", /turned down your sign-in or key/],
    ["OpenAI 429: insufficient_quota", /usage limit or credit has run out/],
    ["fetch failed: ECONNREFUSED 127.0.0.1:11434", /could not be reached/],
    ["Codex CLI is not installed", /ChatGPT connection is not ready/],
    ["Something odd", /Something went wrong part-way through/],
  ];

  it.each(CASES)("words %s plainly, with no technical terms in sight", (error, plain) => {
    const page = progress({ jobStatus: "failed", stageStates: { parse: "completed", evidence: "failed" }, error });
    const [advice] = findAll(page, (x) => x.tag === "strong" && findAll(page, (y) => hasClass(y, "run__outcome")).some((o) => findAll(o, (z) => z === x).length > 0));
    expect(advice).toBeDefined();
    expect(text(advice!)).toMatch(plain);
    expect(text(advice!)).not.toMatch(/\b(API|provider|HTTP|401|429|CLI|Codex)\b/);
    expect((advice!.attrs.title ?? "").length).toBeGreaterThan(0);
  });

  it("keeps the technical name in the tooltip", () => {
    const page = progress({ jobStatus: "failed", stageStates: { parse: "failed" }, error: "401 Unauthorized" });
    const [advice] = findAll(page, (x) => x.tag === "strong" && /turned down/.test(text(x)));
    expect(advice!.attrs.title).toMatch(/API key/);
    expect(advice!.attrs.title).toMatch(/provider/);
  });

  it("leaves no provider or API wording visible on a failed run", () => {
    const page = progress({ jobStatus: "failed", stageStates: { parse: "failed" }, error: "429 rate limit" });
    expect(visibleText(page)).not.toMatch(/AI provider|API key/);
  });
});

// ------------------------------------------------------------ idea brief

const project: Project = {
  id: "p-planter",
  name: "Self-watering planter",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: "2026-12-10T14:00:00.000Z",
  lastRunAt: null,
};
const draft: DraftState = {
  title: "Self-watering planter",
  summary: "",
  description: "A self-watering planter for apartment herbs that uses a wicking reservoir and a small moisture sensor to tell you when to refill.",
  constraints: "",
  assumptions: "",
  targetUsers: "",
  environment: "",
};
type BriefProps = React.ComponentProps<typeof IdeaBrief> & { initialDraft?: DraftState };
const brief = (connection: ConnectionState) =>
  render(
    React.createElement(IdeaBrief as React.FC<BriefProps>, {
      project,
      connection,
      onBack: noop,
      onRenamed: noop,
      onStart: noop,
      onUseDemo: asyncNoop,
      onOpenSettings: noop,
      initialDraft: draft,
    }),
  );

describe("idea brief: an AI with no key saved", () => {
  it.each([
    ["openai", "OpenAI", "OpenAI is selected but no API key is saved."],
    ["anthropic", "Anthropic", "Anthropic is selected but no API key is saved."],
  ])("asks for the %s key in plain words, with API key in a tooltip", (provider, name, detail) => {
    const page = brief({ kind: "none", label: "API key needed", detail, provider } as ConnectionState);
    const [box] = findAll(page, (x) => hasClass(x, "upgrade"));
    expect(visibleText(box!)).toContain(`Add your ${name} key in Settings to run this.`);
    expect(visibleText(box!)).not.toMatch(/\bAPI\b/);
    expect(findAll(box!, (x) => /API key/.test(x.attrs.title ?? ""))).toHaveLength(1);
  });

  it("keeps the other not-connected notes as they were", () => {
    const detail = "Connect an AI account to analyse your own ideas, or explore with demo mode.";
    const page = brief({ kind: "none", label: "No AI connected", detail });
    expect(visibleText(findAll(page, (x) => hasClass(x, "upgrade"))[0]!)).toContain(detail);
  });
});

describe("idea brief: switching to demo mode fails", () => {
  type Actions = {
    switchToDemo?: (onUseDemo: () => Promise<void>) => Promise<string | null>;
    canAutosave?: (state: { loading: boolean; dirty: boolean; loadFailed: boolean; canSave: boolean }) => boolean;
  };
  const { switchToDemo, canAutosave } = load<Actions>("features/idea-wizard/briefActions.ts");

  it("returns a plain message when the switch fails, and none when it works", async () => {
    expect(typeof switchToDemo).toBe("function");
    await expect(switchToDemo!(async () => { throw new Error("saveConfig failed"); })).resolves.toBe("Couldn't switch to demo mode. Try again.");
    let called = 0;
    await expect(switchToDemo!(async () => { called += 1; })).resolves.toBeNull();
    expect(called).toBe(1);
  });

  it("is wired to the Use demo mode button, with the message shown as an alert", () => {
    const source = readFileSync(join(SRC, "features/idea-wizard/IdeaBrief.tsx"), "utf8");
    expect(source).toMatch(/switchToDemo\(onUseDemo\)/);
    expect(source).toMatch(/demoError && \(/);
  });

  describe("no autosave after a failed load", () => {
    it("does not save over the stored draft once the load failed", () => {
      expect(typeof canAutosave).toBe("function");
      expect(canAutosave!({ loading: false, dirty: true, loadFailed: true, canSave: true })).toBe(false);
    });

    it("still saves edits after a good load", () => {
      expect(canAutosave!({ loading: false, dirty: true, loadFailed: false, canSave: true })).toBe(true);
      expect(canAutosave!({ loading: true, dirty: true, loadFailed: false, canSave: true })).toBe(false);
      expect(canAutosave!({ loading: false, dirty: false, loadFailed: false, canSave: true })).toBe(false);
      expect(canAutosave!({ loading: false, dirty: true, loadFailed: false, canSave: false })).toBe(false);
    });

    it("is what the autosave effect checks", () => {
      const source = readFileSync(join(SRC, "features/idea-wizard/IdeaBrief.tsx"), "utf8");
      expect(source).toMatch(/canAutosave\(\{[^}]*loadFailed: Boolean\(loadError\)/);
    });
  });
});
