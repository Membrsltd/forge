/**
 * probeLabs() passes the lab runner's can_materials answer through as
 * canMaterials, the same way it passes can_dynamics. runner.py has always
 * reported it; probeLabs used to drop it, so nothing downstream could say
 * whether the materials lab was available.
 *
 * Python is never started: spawn goes to a scripted fake child that replies
 * as runner.py's probe command would (the pattern labs-error-handling uses).
 */
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mockSpawn = jest.fn();
jest.mock("node:child_process", () => {
  const actual = jest.requireActual("node:child_process");
  return { ...actual, spawn: (...args: unknown[]) => mockSpawn(...args) };
});

import { probeLabs } from "../labs/lab-runner.js";

const PYTHON = process.execPath;

/** A child process stand-in that prints `stdout` and exits 0 once its input is written. */
const fakeChild = (stdout: string) => {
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
        child.stdout.emit("data", Buffer.from(stdout));
        child.emit("close", 0);
      });
    }),
  });
  return child;
};

/**
 * A runner.py probe reply. Boltz-2 and RFdiffusion are on, so probeLabs does
 * not go on to ask a managed GPU runtime: one spawn, one reply.
 */
const probeReply = (extra: Record<string, unknown>) =>
  JSON.stringify({
    python: PYTHON,
    version: "3.11.9",
    numpy: "2.1.1",
    can_cheminfo: false,
    can_dock: false,
    can_circuit: true,
    can_physics: false,
    can_math: false,
    can_stats: false,
    can_business: true,
    can_engineering: true,
    can_alphafold: false,
    can_ngspice: false,
    can_boltz2: true,
    can_rfdiffusion: true,
    can_dynamics: false,
    ...extra,
  }) + "\n";

/** A lab-runner folder findLabRunner accepts: runner.py beside a receptors folder. */
let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "forge-probe-materials-"));
  mkdirSync(join(root, "receptors"));
  writeFileSync(join(root, "runner.py"), "# stand-in; spawn is faked\n");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => mockSpawn.mockReset());

describe("probeLabs: canMaterials", () => {
  it("is true when the lab runner reports can_materials", async () => {
    mockSpawn.mockImplementation(() => fakeChild(probeReply({ can_materials: true })));
    const caps = await probeLabs({ pythonPath: PYTHON, root });
    expect(mockSpawn).toHaveBeenCalledTimes(1);
    expect(caps.canMaterials).toBe(true);
  });

  it("is false when the lab runner reports it false, or leaves it out", async () => {
    mockSpawn.mockImplementation(() => fakeChild(probeReply({ can_materials: false })));
    expect((await probeLabs({ pythonPath: PYTHON, root })).canMaterials).toBe(false);
    mockSpawn.mockImplementation(() => fakeChild(probeReply({})));
    expect((await probeLabs({ pythonPath: PYTHON, root })).canMaterials).toBe(false);
  });

  it("is false when the probe itself fails", async () => {
    mockSpawn.mockImplementation(() => fakeChild("not json\n"));
    expect((await probeLabs({ pythonPath: PYTHON, root })).canMaterials).toBe(false);
  });
});
