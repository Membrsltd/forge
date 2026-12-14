import { guessPython, windowsPythonGuesses } from "../labs/lab-runner.js";

/**
 * Finding Python on Windows.
 *
 * The packaged .exe ships the Python lab runner but not Python itself, and the
 * candidate list was POSIX only: /usr/bin/python3, /opt/homebrew/bin/python3
 * and `${process.env.HOME}/miniconda3/bin/python3`. On Windows HOME is normally
 * unset, so that last one built the literal path
 * "undefined/miniconda3/bin/python3", and conda installs the interpreter at
 * miniconda3\python.exe rather than under bin/. Every candidate missed.
 *
 * The fallback was worse than a miss. The bare name "python3" on Windows is a
 * Microsoft Store app-execution alias, so spawning it opens the Store instead
 * of reporting that nothing was found. gpu-runtime.ts in the same folder
 * already got this right — it uses Scripts/python.exe and prefers "python" —
 * so this was an oversight on the path every ordinary lab takes, not a
 * deliberate choice.
 */
describe("Windows Python discovery", () => {
  const realEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...realEnv };
  });

  it("looks where conda and mamba actually install on Windows", () => {
    process.env.USERPROFILE = "C:\\Users\\rb";
    const guesses = windowsPythonGuesses();
    // python.exe at the distribution root, not bin/python3 underneath it.
    expect(guesses).toContain("C:\\Users\\rb\\miniconda3\\python.exe");
    expect(guesses).toContain("C:\\Users\\rb\\anaconda3\\python.exe");
    expect(guesses).toContain("C:\\Users\\rb\\miniforge3\\python.exe");
    expect(guesses).toContain("C:\\Users\\rb\\mambaforge\\python.exe");
  });

  it("never emits the literal string undefined when the profile is unset", () => {
    // This was the old bug: an unset HOME became a path starting "undefined/".
    delete process.env.USERPROFILE;
    delete process.env.HOME;
    delete process.env.LOCALAPPDATA;
    for (const guess of windowsPythonGuesses()) {
      expect(guess).not.toMatch(/undefined/);
    }
  });

  it("includes the system-wide and python.org locations", () => {
    process.env.USERPROFILE = "C:\\Users\\rb";
    const guesses = windowsPythonGuesses();
    expect(guesses.some((guess) => guess.includes("ProgramData"))).toBe(true);
    expect(guesses.some((guess) => /C:\\Python3\d+\\python\.exe/.test(guess))).toBe(true);
  });

  it("offers no Windows candidate ending in the POSIX bin/python3 layout", () => {
    process.env.USERPROFILE = "C:\\Users\\rb";
    process.env.LOCALAPPDATA = "C:\\Users\\rb\\AppData\\Local";
    for (const guess of windowsPythonGuesses()) {
      expect(guess.endsWith("bin/python3")).toBe(false);
      expect(guess.endsWith("bin\\python3")).toBe(false);
    }
  });

  it("always proposes a real executable name, never a bare alias", () => {
    process.env.USERPROFILE = "C:\\Users\\rb";
    for (const guess of windowsPythonGuesses()) {
      expect(guess.toLowerCase().endsWith("python.exe")).toBe(true);
    }
  });
});

describe("Python discovery, all platforms", () => {
  const realEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...realEnv };
  });

  it("prefers an explicitly configured interpreter that exists", () => {
    // Any real file will do: the check is existsSync, not that it is Python.
    expect(guessPython(process.execPath)).toBe(process.execPath);
  });

  it("ignores a configured path that does not exist", () => {
    expect(guessPython("/definitely/not/here/python3")).not.toBe("/definitely/not/here/python3");
  });

  it("honours FEASIBILITYAI_PYTHON when it points at a real file", () => {
    process.env.FEASIBILITYAI_PYTHON = process.execPath;
    expect(guessPython()).toBe(process.execPath);
  });

  it("falls back to a name the host platform can actually spawn", () => {
    delete process.env.FEASIBILITYAI_PYTHON;
    const fallback = guessPython();
    if (process.platform === "win32") {
      // Not "python3": that is the Store alias, which opens the Store rather
      // than failing honestly.
      expect(fallback).not.toBe("python3");
    } else {
      expect(typeof fallback).toBe("string");
      expect(fallback.length).toBeGreaterThan(0);
    }
  });
});
