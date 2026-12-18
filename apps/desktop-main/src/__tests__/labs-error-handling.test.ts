/**
 * Fragile error paths in labs/lab-runner.ts, each pinned by a test that failed
 * before its fix. See ENGINEERING_NOTES.md, "## Error handling".
 *
 * Python is never started: spawn goes to a scripted fake child.
 */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mockSpawn = jest.fn();
jest.mock("node:child_process", () => {
  const actual = jest.requireActual("node:child_process");
  return { ...actual, spawn: (...args: unknown[]) => mockSpawn(...args) };
});

import { listTargets, runBeamBending } from "../labs/lab-runner.js";

const PYTHON = process.execPath;
const BEAM = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 4000 };

/** A child process stand-in whose stdin is a real event emitter, as a real pipe is. */
const fakeChild = (script: { stdout?: string; code?: number; stdinError?: NodeJS.ErrnoException }) => {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    stdin: EventEmitter & { end: jest.Mock };
    kill: jest.Mock;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = jest.fn();
  child.stdin = Object.assign(new EventEmitter(), {
    end: jest.fn(() => {
      setImmediate(() => {
        // What a real pipe does when the child exits before reading its input:
        // the write fails with EPIPE on stdin, and the child closes on its own.
        if (script.stdinError) child.stdin.emit("error", script.stdinError);
        if (script.stdout !== undefined) child.stdout.emit("data", Buffer.from(script.stdout));
        child.emit("close", script.code ?? 0);
      });
    }),
  });
  return child;
};

afterEach(() => {
  mockSpawn.mockReset();
});

describe("lab-runner: a signal that is already aborted", () => {
  it("rejects with the lab's own stop message and never starts Python", async () => {
    mockSpawn.mockImplementation(() => fakeChild({ stdout: '{"safety_factor": 3.1}\n' }));
    const controller = new AbortController();
    controller.abort();
    await expect(runBeamBending(BEAM, { pythonPath: PYTHON, signal: controller.signal })).rejects.toThrow("The lab was stopped.");
    expect(mockSpawn).not.toHaveBeenCalled();
  });

  it("still runs normally when the signal is live, and when there is none", async () => {
    mockSpawn.mockImplementation(() => fakeChild({ stdout: '{"safety_factor": 3.1}\n' }));
    await expect(runBeamBending(BEAM, { pythonPath: PYTHON, signal: new AbortController().signal })).resolves.toEqual({ safety_factor: 3.1 });
    await expect(runBeamBending(BEAM, { pythonPath: PYTHON })).resolves.toEqual({ safety_factor: 3.1 });
    expect(mockSpawn).toHaveBeenCalledTimes(2);
  });
});

describe("lab-runner: Python exits before reading its input (EPIPE on stdin)", () => {
  it("listens for stdin errors, so a failed write cannot become an uncaught exception", async () => {
    const child = fakeChild({ code: 0, stdout: '{"ok": true}\n' });
    mockSpawn.mockImplementation(() => child);
    await runBeamBending(BEAM, { pythonPath: PYTHON });
    expect(child.stdin.listenerCount("error")).toBeGreaterThan(0);
  });

  it("reports the child's own failure instead of crashing the process", async () => {
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" }) as NodeJS.ErrnoException;
    mockSpawn.mockImplementation(() => fakeChild({ code: 1, stdinError: epipe }));
    await expect(runBeamBending(BEAM, { pythonPath: PYTHON })).rejects.toThrow("The lab exited with code 1: no output");
  });

  it("still returns a reply the child managed to write before the pipe broke", async () => {
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" }) as NodeJS.ErrnoException;
    mockSpawn.mockImplementation(() => fakeChild({ code: 0, stdout: '{"safety_factor": 3.1}\n', stdinError: epipe }));
    await expect(runBeamBending(BEAM, { pythonPath: PYTHON })).resolves.toEqual({ safety_factor: 3.1 });
    // And a reply that is the lab's own error still surfaces as that error.
    mockSpawn.mockImplementation(() => fakeChild({ code: 0, stdout: '{"error": "bad input"}\n', stdinError: epipe }));
    await expect(runBeamBending(BEAM, { pythonPath: PYTHON })).rejects.toThrow("bad input");
  });
});

describe("lab-runner: listTargets when the receptors folder cannot be read", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "forge-lab-root-"));
    writeFileSync(join(root, "runner.py"), "");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("returns no targets rather than throwing (receptors is a file, not a folder)", () => {
    writeFileSync(join(root, "receptors"), "not a folder");
    expect(() => listTargets(root)).not.toThrow();
    expect(listTargets(root)).toEqual([]);
  });

  it("still lists the bundled receptors normally", () => {
    const targets = listTargets();
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((target) => typeof target.key === "string" && target.key.length > 0)).toBe(true);
  });
});
