/**
 * Failure paths in reading the managed GPU runtime's state file
 * (labs/gpu-runtime.ts, readRuntimeState).
 *
 * The whole read sat in a bare `catch { return null }`, so "never installed",
 * "state file unreadable", "state file corrupt" and "interpreter deleted since"
 * all came back as the same null, and Settings showed a runtime that had been
 * installed as simply absent. The return value is unchanged in every case; the
 * reason now reaches the `onProblem` option as a typed record.
 *
 * Options are passed as a variable so the suite compiles against the old code.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gpuRuntimeDir, readRuntimeState } from "../labs/gpu-runtime.js";

type Problem = { kind: "unreadable" | "corrupt" | "stale"; path: string; message: string };

let userData: string;
const statePath = () => join(gpuRuntimeDir(userData), "state.json");
const writeState = (content: string) => {
  mkdirSync(gpuRuntimeDir(userData), { recursive: true });
  writeFileSync(statePath(), content, "utf8");
};
const read = async () => {
  const problems: Problem[] = [];
  const options = { onProblem: (problem: Problem) => void problems.push(problem) };
  const state = await readRuntimeState(userData, options as never);
  return { state, problems };
};

const validState = (pythonPath: string) => ({
  version: 1,
  backend: "cpu",
  torchIndexUrl: null,
  uvTorchBackend: null,
  packages: ["torch"],
  installedAt: "2026-01-01T00:00:00.000Z",
  pythonPath,
});

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), "forge-gpu-state-"));
});
afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

describe("readRuntimeState failure reasons", () => {
  it("reports a state file that is not JSON as corrupt, and still returns null", async () => {
    writeState("{ this is not json");
    const { state, problems } = await read();
    expect(state).toBeNull();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "corrupt", path: statePath() });
    expect(problems[0]!.message).toMatch(/JSON/);
  });

  it("reports a state file with no interpreter path as corrupt", async () => {
    writeState(JSON.stringify({ version: 1, backend: "cpu" }));
    const { state, problems } = await read();
    expect(state).toBeNull();
    expect(problems).toEqual([
      { kind: "corrupt", path: statePath(), message: "The state file has no interpreter path." },
    ]);
  });

  it("reports a state file that is JSON null as corrupt", async () => {
    writeState("null");
    const { state, problems } = await read();
    expect(state).toBeNull();
    expect(problems).toEqual([
      { kind: "corrupt", path: statePath(), message: "The state file has no interpreter path." },
    ]);
  });

  it("reports a deleted interpreter as stale", async () => {
    const gone = join(userData, "gone", "python");
    writeState(JSON.stringify(validState(gone)));
    const { state, problems } = await read();
    expect(state).toBeNull();
    expect(problems).toEqual([
      { kind: "stale", path: statePath(), message: `The runtime's interpreter is missing: ${gone}` },
    ]);
  });

  it("reports a state path it cannot read as unreadable", async () => {
    // A directory where the file should be: readFile fails with EISDIR.
    mkdirSync(statePath(), { recursive: true });
    const { state, problems } = await read();
    expect(state).toBeNull();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "unreadable", path: statePath() });
    expect(problems[0]!.message).toMatch(/EISDIR/);
  });

  it("treats no state file as no runtime, not a problem", async () => {
    const { state, problems } = await read();
    expect(state).toBeNull();
    expect(problems).toEqual([]);
  });

  it("returns the same state and reports nothing for a good file", async () => {
    const saved = validState(process.execPath);
    writeState(JSON.stringify(saved));
    const { state, problems } = await read();
    expect(state).toEqual(saved);
    expect(problems).toEqual([]);
  });

  it("still works with no options, as every existing caller passes none", async () => {
    writeState("{ broken");
    await expect(readRuntimeState(userData)).resolves.toBeNull();
  });
});
