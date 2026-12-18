import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import * as simlab from "../simlab/types.js";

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

const REJECTED_CASES = [
  "blank provenance",
  "whitespace-only provenance",
  '"not measured" without',
  '"not measured: " gives no reason',
  "a number cannot be marked as not measured",
  "an unmeasured quantity cannot carry a value",
  "null is not the unmeasured form",
  "a measured value must be a number, never null",
  "the measured flag is required",
  "a measured value needs a unit and a provenance",
  "there is no separate notMeasured field",
  "an unmeasured quantity has no unit",
  "only the seven simlab channels exist",
  "no runtime constant is exported for a channel",
  "no runtime channel table is exported",
];

describe("SimLabMeasurement and SimLabChannel", () => {
  it("rejects every measurement that does not name a tool or a real not-measured reason, and every channel value", () => {
    expect(diagnosticsFor(FIXTURE)).toEqual([]);
  });

  it(`still holds all ${REJECTED_CASES.length} rejected cases`, () => {
    // Guards against a case being deleted to make the first test pass.
    const source = readFileSync(FIXTURE, "utf8");
    expect(source.match(/@ts-expect-error/g)?.length).toBeGreaterThanOrEqual(REJECTED_CASES.length);
    for (const marker of REJECTED_CASES) {
      expect(source).toContain(marker);
    }
  });

  it("exports no runtime value that is a simlab channel name", () => {
    const channelValues = Object.values(simlab).filter(
      (v) => typeof v === "string" && v.startsWith("simlab:")
    );
    expect(channelValues).toEqual([]);
  });
});
