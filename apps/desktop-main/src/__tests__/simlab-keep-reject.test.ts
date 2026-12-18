import { describe, expect, it } from "@jest/globals";

import { decideKeepOrReject } from "../simlab/keep-reject.js";
import type { SimLabArchiveCell, SimLabArchiveCellKey, SimLabTargetDistance } from "../simlab/types.js";

const cell: SimLabArchiveCellKey = {
  blocker: "Hold time",
  mechanism: "phase-change buffer",
  costBand: "medium",
};

/** Another cell, so "the archive is not empty" and "this cell is taken" differ. */
const elsewhere: SimLabArchiveCellKey = { ...cell, mechanism: "vacuum panel" };

const at = (distance: number, met: boolean, targetId = "blocker-1"): SimLabTargetDistance => ({
  targetId,
  distance,
  unit: "h",
  met,
});

const elite = (key: SimLabArchiveCellKey, attemptId: string, distances: SimLabTargetDistance[]): SimLabArchiveCell => ({
  ...key,
  eliteAttemptId: attemptId,
  distances,
  visits: 1,
  filledAt: "2026-12-18T10:00:00.000Z",
  updatedAt: "2026-12-18T10:00:00.000Z",
});

describe("deciding whether an attempt is kept", () => {
  describe("a change screening already threw out", () => {
    it("is rejected on screening's reason, without being compared to anything", () => {
      const decision = decideKeepOrReject({
        cell,
        distances: [at(2, false)],
        archive: [elite(cell, "a-1", [at(40, false)])],
        screening: { verdict: "rejected", reason: "equipment: needs a wet lab the inventor stated they lack" },
      });

      // It would have beaten the elite on distance, but the figures came from a
      // prediction that was never paid for: nothing measured it.
      expect(decision.decision).toBe("reject");
      expect(decision.reason).toContain("wet lab");
      expect(decision.replacedAttemptId).toBeUndefined();
      expect(decision.filledNewCell).toBe(false);
    });
  });

  describe("an empty cell", () => {
    it("is kept for filling a cell nothing had reached", () => {
      // The archive keeps one elite per cell, so a new cell is worth having
      // even when its numbers are poor: that is what makes the search spread.
      const decision = decideKeepOrReject({
        cell,
        distances: [at(80, false)],
        archive: [elite(elsewhere, "a-1", [at(2, false)])],
      });

      expect(decision.decision).toBe("keep");
      expect(decision.filledNewCell).toBe(true);
      expect(decision.replacedAttemptId).toBeUndefined();
      expect(decision.reason).toMatch(/cell/i);
    });

    it("is kept when the archive is empty altogether", () => {
      const decision = decideKeepOrReject({ cell, distances: [at(80, false)], archive: [] });
      expect(decision.decision).toBe("keep");
      expect(decision.filledNewCell).toBe(true);
    });
  });

  describe("a cell that is already taken", () => {
    it("keeps an attempt that meets a target the elite missed", () => {
      // Meeting a target counts before distance does: a target met is the
      // thing the run is for.
      const decision = decideKeepOrReject({
        cell,
        distances: [at(0, true)],
        archive: [elite(cell, "a-1", [at(3, false)])],
      });

      expect(decision.decision).toBe("keep");
      expect(decision.filledNewCell).toBe(false);
      expect(decision.replacedAttemptId).toBe("a-1");
      expect(decision.reason).toMatch(/meets \d+ of its targets/i);
    });

    it("keeps an attempt that is closer when both meet the same targets", () => {
      const decision = decideKeepOrReject({
        cell,
        distances: [at(4, false)],
        archive: [elite(cell, "a-1", [at(9, false)])],
      });

      expect(decision.decision).toBe("keep");
      expect(decision.replacedAttemptId).toBe("a-1");
    });

    it("rejects an attempt that is further away", () => {
      const decision = decideKeepOrReject({
        cell,
        distances: [at(12, false)],
        archive: [elite(cell, "a-1", [at(9, false)])],
      });

      expect(decision.decision).toBe("reject");
      expect(decision.replacedAttemptId).toBeUndefined();
      expect(decision.reason).toMatch(/closer|further|already/i);
    });

    it("rejects an exact tie, so the archive does not churn", () => {
      // Replacing an equal attempt would rewrite the elite and its filledAt
      // for nothing, and make the run look like it was still improving.
      const decision = decideKeepOrReject({
        cell,
        distances: [at(9, false)],
        archive: [elite(cell, "a-1", [at(9, false)])],
      });

      expect(decision.decision).toBe("reject");
      expect(decision.replacedAttemptId).toBeUndefined();
    });

    it("rejects an attempt that meets fewer targets, however close it looks", () => {
      const decision = decideKeepOrReject({
        cell,
        distances: [at(0.5, false, "blocker-1"), at(30, false, "blocker-2")],
        archive: [elite(cell, "a-1", [at(1, true, "blocker-1"), at(1, true, "blocker-2")])],
      });

      expect(decision.decision).toBe("reject");
      expect(decision.reason).toMatch(/meets \d+ of its targets/i);
    });
  });

  describe("an attempt whose numbers are missing", () => {
    it("is rejected when nothing was measured at all", () => {
      // With no distance there is nothing to file it by, and filing it at 0
      // would read as sitting exactly on target.
      const decision = decideKeepOrReject({ cell, distances: [], archive: [] });

      expect(decision.decision).toBe("reject");
      expect(decision.filledNewCell).toBe(false);
      expect(decision.reason).toMatch(/measured/i);
    });

    it("cannot displace an elite it measured fewer targets than", () => {
      // Comparing a two-target elite against a one-target attempt on totals
      // would reward measuring less.
      const decision = decideKeepOrReject({
        cell,
        distances: [at(1, false, "blocker-1")],
        archive: [elite(cell, "a-1", [at(2, false, "blocker-1"), at(2, false, "blocker-2")])],
      });

      expect(decision.decision).toBe("reject");
      expect(decision.reason).toMatch(/measured/i);
    });
  });

  describe("purity", () => {
    it("does not mutate the archive it is given", () => {
      const archive = [elite(cell, "a-1", [at(9, false)])];
      const before = JSON.stringify(archive);
      decideKeepOrReject({ cell, distances: [at(1, true)], archive });
      expect(JSON.stringify(archive)).toBe(before);
    });
  });
});
