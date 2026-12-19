import { describe, expect, it } from "@jest/globals";

import { describeChemblStanding, problemFrom } from "../simlab/chembl-status.js";
import type { ChemblOrigin } from "../labs/biomed.js";
import type { SourceFailure } from "../labs/source-failure.js";

/*
 * The panel used to say one thing whatever had happened: "ChEMBL returned no
 * measurement for this target, or could not be reached". Two situations with
 * opposite remedies — nothing to find, and a slow service — read the same, and
 * a slow afternoon produced two recordings in a row with no molecules in them
 * and no hint why.
 */

const failure = (over: Partial<SourceFailure> = {}): SourceFailure => ({
  source: "ChEMBL",
  kind: "network",
  message: "x",
  ...over,
});

describe("why ChEMBL could not be used", () => {
  it("says a slow service was slow, and that trying again is the remedy", () => {
    const words = problemFrom([failure({ timedOut: true })]);
    expect(words).toContain("did not answer in time");
    expect(words).toContain("again later");
  });

  it("says when it asked us to slow down", () => {
    expect(problemFrom([failure({ kind: "http", status: 429 })])).toContain("slow down");
  });

  it("names another HTTP status rather than hiding it", () => {
    expect(problemFrom([failure({ kind: "http", status: 503 })])).toContain("HTTP 503");
  });

  it("says it could not be reached for a plain network failure", () => {
    expect(problemFrom([failure()])).toContain("could not be reached");
  });

  it("says nothing was found only when nothing went wrong", () => {
    // The sentence that used to cover everything now means exactly one thing.
    expect(problemFrom([])).toBe("ChEMBL holds no measurements for this target.");
  });

  it("puts a timeout ahead of a generic failure when both happened", () => {
    expect(problemFrom([failure(), failure({ timedOut: true })])).toContain("did not answer in time");
  });
});

describe("whether an answer was live", () => {
  const saved = (savedAt: string, stale: boolean): ChemblOrigin => ({ origin: "saved", savedAt, stale });

  it("says nothing about a copy when every answer was live", () => {
    const out = describeChemblStanding({ failures: [], origins: [["the target", { origin: "live" }]] });
    expect(out.copyNote).toBeNull();
  });

  it("dates a saved copy, so it is never taken for what ChEMBL said today", () => {
    const out = describeChemblStanding({
      failures: [],
      origins: [["the measured inhibitors", saved("2026-12-18T09:00:00.000Z", false)]],
    });
    expect(out.copyNote).toBe("saved copy from 18 Dec 2026");
  });

  it("adds that ChEMBL did not answer when the copy is a fallback", () => {
    const out = describeChemblStanding({
      failures: [failure({ timedOut: true })],
      origins: [["the measured inhibitors", saved("2026-12-10T09:00:00.000Z", true)]],
    });
    expect(out.copyNote).toBe("saved copy from 10 Dec 2026, because ChEMBL did not answer");
  });

  it("reports the oldest copy, since that is how fresh the whole answer is", () => {
    const out = describeChemblStanding({
      failures: [],
      origins: new Map<string, ChemblOrigin>([
        ["the target", saved("2026-12-18T09:00:00.000Z", false)],
        ["the measured potency range", saved("2026-12-02T09:00:00.000Z", false)],
        ["the measured inhibitors", { origin: "live" }],
      ]),
    });
    expect(out.copyNote).toBe("saved copy from 2 Dec 2026");
  });

  it("reads the date in one zone, so the same copy reads the same anywhere", () => {
    // Just before midnight UTC is still the 18th, whatever the local clock says.
    const out = describeChemblStanding({
      failures: [],
      origins: [["x", saved("2026-12-18T23:59:00.000Z", false)]],
    });
    expect(out.copyNote).toContain("18 Dec 2026");
  });

  it("does not invent a date for a stamp it cannot read", () => {
    const out = describeChemblStanding({ failures: [], origins: [["x", saved("not a date", false)]] });
    expect(out.copyNote).toContain("an earlier run");
  });
});
