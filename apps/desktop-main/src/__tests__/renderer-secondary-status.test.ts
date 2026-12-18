import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

/*
 * What the app actually tells the user about a discipline it never stressed.
 *
 * The renderer has no test runner of its own, so nothing executed this
 * formatter and a false sentence reached the window unnoticed: every skip
 * reported "the exploration budget ran out", including skips caused by the
 * user cancelling the run. The main process had the cause and the renderer
 * contract had nowhere to put it.
 *
 * redesignFormat.ts imports nothing, so it can be transpiled and run here --
 * the same approach renderer-contract.test.ts uses to read renderer source
 * from the main-process suite.
 */

const FORMAT_TS = resolve(__dirname, "../../../desktop-renderer/src/features/projects/redesignFormat.ts");

type Status = { domain: string; status: string; detail: string };
type Explorer = { secondarySurvival?: unknown[]; secondary?: unknown[] };

const loadFormatter = (): ((explorer: Explorer) => Status[]) => {
  const source = readFileSync(FORMAT_TS, "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  // eslint-disable-next-line no-new-func
  new Function("exports", "module", js)(module.exports, module);
  const fn = module.exports.formatSecondaryDisciplineStatus;
  if (typeof fn !== "function") throw new Error("formatSecondaryDisciplineStatus is not exported");
  return fn as (explorer: Explorer) => Status[];
};

const entry = (extra: Record<string, unknown>) => ({
  domain: "business",
  candidateId: "business-r0c1",
  candidateTitle: "Hosted service",
  ...extra,
});

describe("what the app says about a secondary discipline it never stressed", () => {
  it("names the cancellation rather than blaming the clock", () => {
    const formatter = loadFormatter();

    const [cancelled] = formatter({
      secondarySurvival: [entry({ skippedForTime: true, skippedBecause: "cancelled" })],
    });
    expect(cancelled?.detail).toContain("the run was cancelled");
    /*
     * The exact sentence that was wrong. A run the user stopped was reported
     * as one the budget ran out on -- a claim about why their own machine gave
     * up, and the one thing the reader cannot check.
     */
    expect(cancelled?.detail).not.toContain("budget ran out");

    const [budget] = formatter({
      secondarySurvival: [entry({ skippedForTime: true, skippedBecause: "budget" })],
    });
    expect(budget?.detail).toContain("the exploration budget ran out");
    expect(budget?.detail).not.toContain("cancelled");
    expect(budget?.status).toBe("skipped-for-time");

    // The two causes must not render identically, which is how this slipped.
    expect(cancelled?.detail).not.toBe(budget?.detail);
  });

  it("still has something to say when the cause is absent", () => {
    /*
     * Records written before the cause existed carry skippedForTime alone.
     * They keep the budget wording, which is what they meant at the time.
     */
    const formatter = loadFormatter();
    const [old] = formatter({ secondarySurvival: [entry({ skippedForTime: true })] });
    expect(old?.status).toBe("skipped-for-time");
    expect(old?.detail).toContain("budget ran out");
  });
});
