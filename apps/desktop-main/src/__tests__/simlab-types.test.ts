import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

/*
 * The Simulator Lab contract (simlab/types.ts) is types only, so its rules are
 * checked by compiling, not by running: Jest's ts-jest transform here only
 * transpiles (isolatedModules), so it would never see a type error. This test
 * compiles fixtures/simlab-measurement-types.ts with the checker and requires
 * no diagnostics. Each case the contract must reject is marked
 * @ts-expect-error there; if the contract lets one through, the directive is
 * unused and TypeScript reports TS2578, which fails this test.
 */

const FIXTURE = resolve(__dirname, "fixtures/simlab-measurement-types.ts");

const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  types: [],
};

const diagnosticsFor = (file: string): string[] => {
  const program = ts.createProgram([file], COMPILER_OPTIONS);
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const message = ts.flattenDiagnosticMessageText(d.messageText, "\n");
    if (!d.file || d.start === undefined) return `TS${d.code}: ${message}`;
    const { line } = d.file.getLineAndCharacterOfPosition(d.start);
    return `${d.file.fileName.split("/").pop()}:${line + 1} TS${d.code}: ${message}`;
  });
};

describe("SimLabMeasurement provenance", () => {
  it("rejects every measurement that does not name a tool or a real not-measured reason", () => {
    expect(diagnosticsFor(FIXTURE)).toEqual([]);
  });

  it("still holds every rejected and accepted case", () => {
    // Guards against a case being deleted to make the first test pass.
    const source = readFileSync(FIXTURE, "utf8");
    expect(source.match(/@ts-expect-error/g)?.length).toBeGreaterThanOrEqual(7);
    for (const marker of [
      "blank provenance",
      "whitespace-only provenance",
      '"not measured" without',
      '"not measured: " gives no reason',
      "a number cannot be marked as not measured",
      "a reason starting with whitespace",
      "a missing lab must be a known lab or cascade stage",
      "reasonStartsWithDigit",
      "reasonStartsWithBracket",
      "reasonStartsWithQuote",
      "measuredByStage",
    ]) {
      expect(source).toContain(marker);
    }
  });
});
