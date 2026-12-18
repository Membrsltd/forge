import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

/*
 * The share the app prints has to be over the trials the share is over.
 *
 * `share` and the Wilson interval are both computed over the combinations the
 * lab actually judged (held + broke). The renderer printed `held/trials`
 * beside the percentage, so a refused trial put two denominators next to each
 * other: "10%" alongside "3/40", which is 7.5%. The engine's own prose had the
 * same bug and was fixed; the renderer's copy was merged later and kept it.
 *
 * The renderer has no test runner, so each module is transpiled and run here.
 * Three files print this figure and they are NOT one path -- the markdown
 * export and the panel each have their own copy of the line -- so all three
 * are loaded and checked, not just the shared formatter.
 */

const RENDERER = resolve(__dirname, "../../../desktop-renderer/src/features/projects");

/** Transpile one renderer module, resolving its imports the same way. */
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

const load = (name: string): Record<string, unknown> => loadFile(resolve(RENDERER, name));

const loadFormatter = (): ((margin: unknown, stressMix: unknown) => string[]) => {
  const fn = load("marginFormat").formatMarginTextLines;
  if (typeof fn !== "function") throw new Error("formatMarginTextLines is not exported");
  return fn as (margin: unknown, stressMix: unknown) => string[];
};

/** A report where the lab refused some of the drawn combinations. */
const reportWithRefusals = {
  candidateId: "c1",
  candidateTitle: "Divider",
  attempted: true,
  stoppedBecause: "complete",
  subsystems: [
    {
      subsystem: "circuit",
      label: "circuit",
      nominalVerdict: "within requirement",
      axes: [
        {
          axis: "supply",
          label: "supply voltage",
          variable: "netlist (every source)",
          direction: "up",
          minFactor: 1,
          maxFactor: 4,
          worstFactor: 1.5,
          basis: "probe",
        },
      ],
      labCalls: 41,
      sample: {
        seed: 1682428894,
        trials: 40,
        held: 3,
        broke: 27,
        notRun: 10,
        // 3 / (3 + 27) = 0.1, NOT 3 / 40 = 0.075.
        share: 0.1,
        wilsonLow: 0.034599,
        wilsonHigh: 0.256214,
        label: "share of sampled combinations within these ranges",
      },
    },
  ],
};

describe("the share the app prints", () => {
  it("counts held against the judged trials, not every trial drawn", () => {
    const format = loadFormatter();
    const line = format(undefined, reportWithRefusals).find((text) => text.includes("share of sampled"));
    expect(line).toBeDefined();

    /*
     * The percentage and the fraction have to describe the same set. 3/30 is
     * the 10% that is printed; 3/40 is 7.5% and contradicts it on the same
     * line.
     */
    expect(line).toContain("3/30");
    expect(line).not.toContain("3/40");
    expect(line).toContain("10%");

    // The refused draws are still named, so 40 can be reconstructed.
    expect(line).toContain("10 refused by the lab");

    // And the interval, which is over the same 30, is unchanged.
    expect(line).toContain("3.5%");
    expect(line).toContain("25.6%");
  });

  it("counts it the same way in the markdown export, which has its own copy of the line", () => {
    /*
     * JobExport.tsx does not route through formatMarginTextLines: it builds
     * the same sentence itself. Fixing only the shared formatter left the
     * export still contradicting itself.
     */
    const markdown = load("JobExport").formatJobMarkdown as (
      job: unknown,
      variation?: unknown,
      redesign?: unknown,
      redesignPath?: unknown,
      explorer?: unknown,
      margin?: unknown,
      stressMix?: unknown
    ) => string;
    const text = markdown(
      {
        id: "job-1",
        projectId: "p1",
        status: "done",
        startedAt: "2026-12-17T00:00:00.000Z",
        endedAt: "2026-12-17T00:01:00.000Z",
        stages: { explore: "done" },
        logs: [],
        artifacts: [],
      },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      reportWithRefusals
    );
    const line = text.split("\n").find((row) => row.includes("share of sampled"));
    expect(line).toBeDefined();
    expect(line).toContain("3/30");
    expect(line).not.toContain("3/40");
  });

  it("counts it the same way in the project panel, including the sentence under it", () => {
    /*
     * MarginPanel.tsx has its own JSX, and a second sentence naming the draw
     * count. Both have to be over the judged trials, or the panel disagrees
     * with itself three lines apart.
     */
    const { MarginPanel } = load("MarginPanel") as {
      MarginPanel: (props: unknown) => unknown;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { renderToStaticMarkup } = require("react-dom/server") as {
      renderToStaticMarkup: (node: unknown) => string;
    };
    const html = renderToStaticMarkup(MarginPanel({ stressMix: reportWithRefusals }));

    expect(html).toContain("3 of 30 judged held");
    expect(html).not.toContain("3 of 40");
    // And the sentence below it, which named the drawn count.
    expect(html).toContain("30");
    expect(html).not.toMatch(/across 40 reproducible draws/);
  });

  it("agrees with the engine's own sentence about the same sample", () => {
    /*
     * The engine says "3 of 30 judged combinations". The app must not say a
     * different number for the identical report -- one of the two would then
     * be wrong, and a reader has no way to tell which.
     */
    const format = loadFormatter();
    const line = format(undefined, reportWithRefusals).find((text) => text.includes("share of sampled"));
    const judged = reportWithRefusals.subsystems[0]!.sample.held + reportWithRefusals.subsystems[0]!.sample.broke;
    expect(line).toContain(`${reportWithRefusals.subsystems[0]!.sample.held}/${judged}`);
  });
});
