import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

/*
 * The survival panel must not claim a figure held when nobody judged it.
 *
 * Six review rounds have found the same defect in six places: a figure or a
 * condition the labs did not rule on reading as a pass. Five of them were in
 * the main process and are now routed through one helper each --
 * `labRulingFor` for a figure, `conditionRulingFor` for a condition. The sixth
 * was here: `SurvivalPanel.tsx` recomputes the answer from `delta.broke` alone,
 * so a dropped body whose simulated window ran out showed
 *
 *     survives  impact speed
 *     Held across every varied condition tried.
 *
 * while the main process said, of the same report, `10% higher drop —
 * unjudged.` and left the figure out of `survived` entirely.
 *
 * The renderer has no test runner, so the module is transpiled and run here,
 * the way renderer-share-denominator.test.ts and hardening-format.test.ts do.
 * These two functions are pure and are exported for exactly this reason.
 */

const RENDERER = resolve(__dirname, "../../../desktop-renderer/src/features/projects");

const loadFile = (filePath: string): Record<string, unknown> => {
  const cleanPath = filePath.replace(/\.js$/, "");
  const file = existsSync(`${cleanPath}.ts`)
    ? `${cleanPath}.ts`
    : existsSync(`${cleanPath}.tsx`)
      ? `${cleanPath}.tsx`
      : cleanPath;
  const dir = resolve(file, "..");
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  const req = (request: string): Record<string, unknown> => {
    // A stylesheet first: it is a relative path too, and transpiling one as
    // TypeScript fails with a bare syntax error.
    if (request.endsWith(".css")) return {};
    /*
     * Resolved against the importing file's own directory, not the test's.
     * The renderer modules import across their own tree ("../../lib/toast"),
     * and a loader that only followed "./" siblings reported those as missing
     * modules the moment a panel was moved into a subfolder.
     */
    if (request.startsWith("./") || request.startsWith("../")) {
      return loadFile(resolve(dir, request));
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(request) as Record<string, unknown>;
  };
  // eslint-disable-next-line no-new-func
  new Function("exports", "module", "require", js)(module.exports, module, req);
  return module.exports;
};

/** Transpile one renderer module by name, from the projects folder. */
const load = (name: string): Record<string, unknown> => loadFile(resolve(RENDERER, name));

type Summary = { label: string; hasLine: boolean; broke: boolean; judged: boolean; brokenBy: string[] };
type Badge = { label: string; className: string };

const panel = () => {
  const mod = load("SurvivalPanel");
  const summarize = mod.summarizeWatchedFigures as (
    outcomes: unknown[],
    broke: unknown[],
    survived: string[]
  ) => Summary[];
  const badge = mod.subsystemBadge as (outcomes: unknown[], summaries: Summary[], brokeCount: number) => Badge;
  const status = mod.watchedFigureStatus as (item: Summary) => { badge: string; className: string; note: string };
  if (typeof summarize !== "function") throw new Error("summarizeWatchedFigures is not exported");
  if (typeof badge !== "function") throw new Error("subsystemBadge is not exported");
  if (typeof status !== "function") throw new Error("watchedFigureStatus is not exported");
  return { summarize, badge, status };
};

const delta = (label: string, broke: boolean | null) => ({
  key: label,
  label,
  baseline: 20.4,
  varied: 21.1,
  changePct: 3.4,
  broke,
  standard: "the proposal's own stated limit",
});

/*
 * The real shape, from the drop test the review reproduced: a 10% higher drop
 * leaves the simulated window, so the lab produces no value and no verdict
 * there, while the other two conditions measure the figure and it holds.
 * `survived` is the main process's own answer and correctly excludes it.
 */
const DROP_OUTCOMES = [
  {
    condition: { key: "dynamics-speed-110", label: "10% faster release", kind: "load", basis: "b" },
    measured: { impact_speed_m_s: 21.1 },
    deltas: [delta("impact speed", false), delta("maximum height", null)],
    ruling: "degraded",
    verdict: "degrades",
  },
  {
    condition: { key: "dynamics-height-110", label: "10% higher drop", kind: "tolerance", basis: "b" },
    measured: {},
    deltas: [],
    ruling: "unjudged",
    verdict: "not-run",
    unjudged: ["flight time", "range", "impact speed"],
    note: "The lab produced no value, and so no verdict, for flight time; range; impact speed at this operating point.",
  },
  {
    condition: { key: "dynamics-mass-110", label: "10% heavier body", kind: "tolerance", basis: "b" },
    measured: { impact_speed_m_s: 20.4 },
    deltas: [delta("impact speed", false), delta("maximum height", null)],
    ruling: "held",
    verdict: "holds",
  },
];

describe("the survival panel never claims a figure held when nobody judged it", () => {
  it("R-1: a figure the labs left unjudged is not badged 'survives'", () => {
    const { summarize } = panel();
    // The main process's own answer: maximum height survived, impact speed did not.
    const summaries = summarize(DROP_OUTCOMES, [], ["maximum height"]);
    const impact = summaries.find((item) => item.label === "impact speed");
    expect(impact).toBeDefined();
    expect(impact!.broke).toBe(false);
    // It has a pass/fail line and it did not break, so the old code called it
    // "survives". It is not in `survived`, because the labs did not judge it
    // everywhere, and that is the answer the panel has to show.
    expect(impact!.judged).toBe(false);

    const height = summaries.find((item) => item.label === "maximum height");
    expect(height).toBeDefined();
    expect(height!.judged).toBe(true);
  });

  it("R-1: a figure that really did hold everywhere is still judged", () => {
    const { summarize } = panel();
    const summaries = summarize(
      DROP_OUTCOMES.filter((outcome) => outcome.ruling !== "unjudged"),
      [],
      ["impact speed", "maximum height"]
    );
    for (const item of summaries) {
      expect(item.judged).toBe(true);
      expect(item.broke).toBe(false);
    }
  });

  it("R-1: a broken figure stays broken whatever the survived list says", () => {
    const { summarize } = panel();
    const summaries = summarize(DROP_OUTCOMES, [{ label: "impact speed", underConditions: ["10% faster release"] }], []);
    const impact = summaries.find((item) => item.label === "impact speed");
    expect(impact!.broke).toBe(true);
    // The labs called it a failure, so they ruled on it: "broke but unjudged"
    // is not a state any report can be in.
    expect(impact!.judged).toBe(true);
  });

  it("R-1: the row for an unjudged figure says so, and does not say it held", () => {
    const { summarize, status } = panel();
    const summaries = summarize(DROP_OUTCOMES, [], ["maximum height"]);
    const impact = status(summaries.find((item) => item.label === "impact speed")!);
    expect(impact.badge).toBe("unjudged");
    expect(impact.className).not.toContain("badge--go");
    expect(impact.note).not.toContain("Held across every varied condition tried");
    expect(impact.note).toMatch(/unjudged is not a pass/);

    // Maximum height carries no line at all in this proposal, so it gets the
    // third word rather than either of the first two.
    expect(status(summaries.find((item) => item.label === "maximum height")!).badge).toBe("no line drawn");

    // And the same figure, in a run where every condition judged it, does say
    // it held -- the fix withholds the claim, it does not abolish it.
    const allJudged = summarize(
      DROP_OUTCOMES.filter((outcome) => outcome.ruling !== "unjudged"),
      [],
      ["impact speed", "maximum height"]
    );
    const held = status(allJudged.find((item) => item.label === "impact speed")!);
    expect(held.badge).toBe("survives");
    expect(held.note).toBe("Held across every varied condition tried.");
  });

  it("R-1: a figure with no pass/fail line is still 'no line drawn', not 'unjudged'", () => {
    const { summarize, status } = panel();
    // Every delta null and the figure in `survived`: the lab measured it at
    // every condition and simply draws no line. That is a different answer
    // from "nobody judged it", and the panel has both words.
    const noLine = [
      {
        condition: { key: "dynamics-speed-110", label: "10% faster release", kind: "load", basis: "b" },
        measured: { range_m: 3.1 },
        deltas: [delta("range", null)],
        ruling: "no-line",
        verdict: "holds",
      },
    ];
    const summaries = summarize(noLine, [], ["range"]);
    expect(status(summaries[0]).badge).toBe("no line drawn");
  });

  it("R-1: a broken figure's row names the conditions it broke under", () => {
    const { summarize, status } = panel();
    const summaries = summarize(DROP_OUTCOMES, [{ label: "impact speed", underConditions: ["10% faster release"] }], []);
    const impact = status(summaries.find((item) => item.label === "impact speed")!);
    expect(impact.badge).toBe("breaks");
    expect(impact.note).toContain("10% faster release");
  });

  it("R-1: the subsystem badge follows the same answer", () => {
    const { summarize, badge } = panel();
    const summaries = summarize(DROP_OUTCOMES, [], ["maximum height"]);
    const mark = badge(DROP_OUTCOMES, summaries, 0);
    // Not "survives": one of its figures was never judged.
    expect(mark.label).not.toBe("survives");
    expect(mark.className).not.toContain("badge--go");
  });

  it("R-1: a subsystem whose conditions were measured is not badged 'not run'", () => {
    /*
     * The regression the round-five projection introduced. An unjudged
     * condition is stored as "not-run", because the record's type has no word
     * for it, and the badge filtered on that string -- so a mount with four
     * measured figures at every condition was badged "not run" in the red
     * no-go styling while the table beneath it showed the measurements.
     */
    const { summarize, badge } = panel();
    const measuredButUnjudged = [
      {
        condition: { key: "dynamics-force-125", label: "25% larger step force", kind: "load", basis: "b" },
        measured: { peak_displacement_m: 0.1 },
        deltas: [delta("peak displacement", null), delta("final displacement", null)],
        ruling: "unjudged",
        verdict: "not-run",
        unjudged: ["settling time"],
      },
      {
        condition: { key: "dynamics-stiffness-90", label: "10% softer spring", kind: "tolerance", basis: "b" },
        measured: { peak_displacement_m: 0.11 },
        deltas: [delta("peak displacement", null), delta("final displacement", null)],
        ruling: "unjudged",
        verdict: "not-run",
        unjudged: ["settling time"],
      },
    ];
    const summaries = summarize(measuredButUnjudged, [], []);
    const mark = badge(measuredButUnjudged, summaries, 0);
    expect(mark.label).not.toBe("not run");
    expect(mark.className).not.toContain("badge--nogo");
  });

  it("R-1: a subsystem the tools really never ran is still badged 'not run'", () => {
    const { summarize, badge } = panel();
    const refused = [
      {
        condition: { key: "dynamics-force-125", label: "25% larger step force", kind: "load", basis: "b" },
        measured: {},
        deltas: [],
        verdict: "not-run",
        note: "The dynamics lab was not available to this run.",
      },
    ];
    const summaries = summarize(refused, [], []);
    expect(badge(refused, summaries, 0).label).toBe("not run");
  });

  it("R-1: a breaking subsystem is still badged 'breaks'", () => {
    const { summarize, badge } = panel();
    const summaries = summarize(DROP_OUTCOMES, [{ label: "impact speed", underConditions: ["10% faster release"] }], []);
    expect(badge(DROP_OUTCOMES, summaries, 1).label).toBe("breaks");
  });
});
