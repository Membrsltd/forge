import { readFileSync } from "node:fs";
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
 * marginFormat.ts imports nothing, so it can be transpiled and run here.
 */

const RENDERER = resolve(__dirname, "../../../desktop-renderer/src/features/projects");

/** Transpile one renderer module, resolving its sibling imports the same way. */
const load = (name: string): Record<string, unknown> => {
  const js = ts.transpileModule(readFileSync(resolve(RENDERER, `${name}.ts`), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  const req = (request: string): Record<string, unknown> => {
    if (request.startsWith("./")) return load(request.slice(2));
    throw new Error(`unexpected import in renderer source: ${request}`);
  };
  // eslint-disable-next-line no-new-func
  new Function("exports", "module", "require", js)(module.exports, module, req);
  return module.exports;
};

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
