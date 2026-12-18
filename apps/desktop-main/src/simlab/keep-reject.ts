/**
 * Whether an attempt earns a place in the Simulator Lab's archive.
 *
 * The archive is MAP-Elites: one elite per cell, cells binned by the blocker
 * attacked, the mechanism used and the cost band. That shape decides the rule.
 * An attempt is kept when it reaches a cell nothing had reached, or when it
 * beats the attempt already sitting in its cell. Everything else is rejected,
 * and rejecting is normal: most attempts are.
 *
 * Pure, and it does not touch the archive it is given; applying the decision is
 * the caller's.
 */

import type {
  SimLabArchiveCell,
  SimLabArchiveCellKey,
  SimLabDecision,
  SimLabTargetDistance,
} from "./types.js";

export type SimLabKeepRejectInput = {
  /** The cell this attempt falls in. */
  cell: SimLabArchiveCellKey;
  /** Its distance to each target that was actually measured. */
  distances: readonly SimLabTargetDistance[];
  /** The archive as it stands. */
  archive: readonly SimLabArchiveCell[];
  /** What screening said, when it ran. */
  screening?: { verdict: "ready" | "rejected"; reason?: string };
};

export type SimLabKeepRejectResult = {
  decision: SimLabDecision;
  /** Why, in words that can be read against the figures. */
  reason: string;
  /** True when the attempt took a cell nothing had reached. */
  filledNewCell: boolean;
  /** The elite it displaced, when it beat one. */
  replacedAttemptId?: string;
};

const sameCell = (a: SimLabArchiveCellKey, b: SimLabArchiveCellKey): boolean =>
  a.blocker === b.blocker && a.mechanism === b.mechanism && a.costBand === b.costBand;

const metCount = (distances: readonly SimLabTargetDistance[]): number =>
  distances.filter((distance) => distance.met).length;

/**
 * Total distance over the targets that were measured.
 *
 * Only ever compared between two attempts measured on the same targets, which
 * the caller of this function checks first: summing across different target
 * sets would reward measuring less.
 */
const totalDistance = (distances: readonly SimLabTargetDistance[]): number =>
  distances.reduce((sum, distance) => sum + Math.abs(distance.distance), 0);

export const decideKeepOrReject = (input: SimLabKeepRejectInput): SimLabKeepRejectResult => {
  const { cell, distances, archive, screening } = input;

  // Screening's word is final: the figures behind a screened-out change come
  // from a prediction nobody paid to check.
  if (screening?.verdict === "rejected") {
    return {
      decision: "reject",
      reason: screening.reason ?? "screening ruled this change out before it was evaluated",
      filledNewCell: false,
    };
  }

  // Nothing to file it by. A missing distance is not a distance of 0, which
  // would read as sitting exactly on target.
  if (distances.length === 0) {
    return {
      decision: "reject",
      reason: "nothing was measured for this attempt, so there is no distance to file it by",
      filledNewCell: false,
    };
  }

  const incumbent = archive.find((entry) => sameCell(entry, cell));
  if (!incumbent) {
    // Worth having whatever its numbers say: one elite per cell is what makes
    // the search spread instead of crowding around a single good answer.
    return {
      decision: "keep",
      reason: "first attempt to reach this cell, so it becomes its elite",
      filledNewCell: true,
    };
  }

  // A target met is what the run is for, so it settles the comparison before
  // distance is considered.
  const mine = metCount(distances);
  const theirs = metCount(incumbent.distances);
  if (mine > theirs) {
    return {
      decision: "keep",
      reason: `meets ${mine} of its targets against the cell's elite ${theirs}`,
      filledNewCell: false,
      replacedAttemptId: incumbent.eliteAttemptId,
    };
  }
  if (mine < theirs) {
    return {
      decision: "reject",
      reason: `meets ${mine} of its targets where the cell's elite meets ${theirs}`,
      filledNewCell: false,
    };
  }

  // Equal on targets met, so compare distance — but only if both were measured
  // on the same targets. Otherwise the totals are not comparable, and the
  // attempt that measured less would win by having less to add up.
  const myTargets = [...new Set(distances.map((distance) => distance.targetId))].sort();
  const theirTargets = [...new Set(incumbent.distances.map((distance) => distance.targetId))].sort();
  if (myTargets.join("\u0000") !== theirTargets.join("\u0000")) {
    return {
      decision: "reject",
      reason:
        `measured ${myTargets.length} of this cell's targets where its elite measured ` +
        `${theirTargets.length}, so the two cannot be compared`,
      filledNewCell: false,
    };
  }

  const myTotal = totalDistance(distances);
  const theirTotal = totalDistance(incumbent.distances);
  if (myTotal < theirTotal) {
    return {
      decision: "keep",
      reason: `closer to this cell's targets than its elite (${myTotal} against ${theirTotal})`,
      filledNewCell: false,
      replacedAttemptId: incumbent.eliteAttemptId,
    };
  }

  // A tie is not an improvement. Replacing an equal attempt would rewrite the
  // elite and its filledAt for nothing, and make the run look as though it
  // were still improving when it had stopped.
  return {
    decision: "reject",
    reason:
      myTotal === theirTotal
        ? `no closer than the attempt already in this cell (both ${myTotal})`
        : `further from this cell's targets than its elite (${myTotal} against ${theirTotal})`,
    filledNewCell: false,
  };
};
