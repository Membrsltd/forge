/**
 * Whatever was still running when the app was last closed was cut off, not
 * finished. ipc.ts already tidies interrupted analysis jobs at startup;
 * Simulator Lab runs need the same, or a run killed mid-flight stays "running"
 * for ever and can never be resumed.
 *
 * Electron and the database module are mocked, the way export-ipc-handlers
 * does it, so this exercises the real registerIpcHandlers.
 */
import { beforeAll, describe, expect, it, jest } from "@jest/globals";

const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();

jest.mock("electron", () => ({
  app: { getPath: () => "/tmp/forge-simlab-startup", getName: () => "Forge", getVersion: () => "0.0.0" },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mockHandlers.set(channel, handler);
    },
    on: () => undefined,
  },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
  net: {},
  safeStorage: { isEncryptionAvailable: () => false },
}));

jest.mock("../db.js");

import * as db from "../db.js";

const mocked = jest.mocked(db);

beforeAll(async () => {
  const { registerIpcHandlers } = await import("../ipc.js");
  registerIpcHandlers({} as never);
});

describe("tidying Simulator Lab runs at startup", () => {
  it("marks runs that were cut off as resumable", () => {
    // Nothing can be running yet, so a run still marked running was interrupted.
    expect(mocked.markInterruptedSimLabRunsResumable).toHaveBeenCalled();
  });

  it("tidies them alongside the interrupted analysis jobs, not instead of them", () => {
    expect(mocked.failInterruptedJobs).toHaveBeenCalled();
  });
});
