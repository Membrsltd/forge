/**
 * Wires the Simulator Lab's screening cascade to the engines this repo already
 * has: labs/constraints.ts, labs/lab-runner.ts (rdkit and docking, through
 * Python) and compound-check.ts (the cached online lookup).
 *
 * Three rules hold everywhere in this module, and they are the reason it is
 * worth having rather than calling the engines inline:
 *
 * 1. A stage that cannot run reports "unavailable". It never reports a pass,
 *    which would launder an unchecked change as a checked one, and never a
 *    rejection, which would throw a change away for the machine's shortcoming.
 * 2. An engine that throws is also "unavailable". A crash is not evidence
 *    against a change. Every call here is wrapped for that reason.
 * 3. Nothing here invents a number. A stage with nothing to measure says so.
 *
 * The engines are injected rather than imported for use, so that a test can
 * drive every path without Python on the machine. The dependency types are
 * the real functions' own, so a change to an engine's signature breaks this
 * module at the typecheck rather than at runtime.
 */

import type { checkCompounds } from "../compound-check.js";
import type { checkStepConstraints } from "../labs/constraints.js";
import type { LabCapabilities, runCheminfo, runDock } from "../labs/lab-runner.js";
import type { SimLabCascadeStageRun, SimLabStageOutcome } from "./cascade.js";
import type { SimLabCascadeStage, SimLabMeasurement, SimLabTarget } from "./types.js";

/** What the attempt is proposing, in the terms the engines need. */
export type SimLabStageCandidate = {
  /** The change in words, as the attempt describes it. */
  change: string;
  /** Its structure, when the change is a molecule at all. */
  smiles?: string;
  /** Compound names to look up in the cached online database. */
  compoundNames?: string[];
  /** Which receptor to dock against. */
  receptorKey?: string;
};

/** A surrogate's prediction about one target. */
export type SimLabSurrogatePrediction = {
  targetId: string;
  predictedMargin: number;
  surrogateUncertainty: number | null;
  unit: string;
  surrogate: string;
};

export type SimLabStageEngines = {
  /** What this machine can actually run. */
  labs: Pick<LabCapabilities, "canCheminfo" | "canDock">;
  candidate: SimLabStageCandidate;
  /** Checks the change against constraints the inventor already stated. */
  constraintCheck?: () => ReturnType<typeof checkStepConstraints>;
  cheminfo?: typeof runCheminfo;
  compounds?: typeof checkCompounds;
  dock?: typeof runDock;
  /**
   * The attempt's own numerical model, already built. Building one is a
   * modelling decision that belongs to whoever proposes the change, not to the
   * wiring, so it is supplied rather than assembled here.
   */
  simulate?: () => { name: string; value: number; unit: string }[];
  /**
   * Predicts a margin to a target. Absent by default: nothing in this repo
   * predicts one yet, and a made-up margin is the one number that must never
   * appear, since it would skip the expensive stage on no basis at all.
   */
  surrogate?: () => SimLabSurrogatePrediction | null;
};

const unavailable = (stage: SimLabCascadeStage, reason: string): SimLabStageOutcome => ({
  stage,
  verdict: "unavailable",
  reason,
  measurements: [],
});

const pass = (stage: SimLabCascadeStage, measurements: SimLabMeasurement[] = []): SimLabStageOutcome => ({
  stage,
  verdict: "pass",
  measurements,
});

const reject = (
  stage: SimLabCascadeStage,
  reason: string,
  measurements: SimLabMeasurement[] = []
): SimLabStageOutcome => ({ stage, verdict: "reject", reason, measurements });

/** Runs an engine, turning a throw into "unavailable" rather than a verdict. */
const attempt = async (
  stage: SimLabCascadeStage,
  work: () => Promise<SimLabStageOutcome>
): Promise<SimLabStageOutcome> => {
  try {
    return await work();
  } catch (error) {
    // A crash says nothing about the change, so it must not rule it out.
    return unavailable(stage, error instanceof Error ? error.message : String(error));
  }
};

/** Whether a measured value satisfies the target it was aimed at. */
const meetsTarget = (target: SimLabTarget, value: number): boolean => {
  if (!Number.isFinite(value)) return false;
  if (target.comparator === "<=") return value <= target.value;
  if (target.comparator === ">=") return value >= target.value;
  return value === target.value;
};

/**
 * Builds the cascade's stage runner for one candidate.
 *
 * Closed over the candidate deliberately: the cascade's own context carries
 * the change, the cell and the targets, and knows nothing about structures or
 * receptors, which is right — it orders stages, it does not understand
 * chemistry. The structure the labs need lives here instead.
 */
export const createStageRun = (engines: SimLabStageEngines): SimLabCascadeStageRun => {
  const { labs, candidate } = engines;

  return async (stage, context): Promise<SimLabStageOutcome> => {
    switch (stage) {
      case "hard-constraints": {
        if (!engines.constraintCheck) {
          return unavailable(stage, "no stated constraints to check this change against");
        }
        return attempt(stage, async () => {
          const { violations } = engines.constraintCheck!();
          // Only a blocker stops the run. A gap is recorded by the evaluator
          // at severity "gap" and still leaves the route walkable.
          const blockers = violations.filter((violation) => violation.severity !== "gap");
          if (blockers.length === 0) return pass(stage);
          return reject(
            stage,
            // The kind prefix is how constraints.ts names what broke, and
            // keeping it lets a reader see whether this was about money.
            blockers.map((violation) => `${violation.kind}: ${violation.reason}`).join("; ")
          );
        });
      }

      case "rdkit": {
        if (!labs.canCheminfo || !engines.cheminfo) {
          return unavailable(stage, "rdkit is not installed on this machine");
        }
        if (!candidate.smiles) {
          return unavailable(stage, "the change carries no structure (no SMILES) for rdkit to read");
        }
        return attempt(stage, async () => {
          const read = await engines.cheminfo!(candidate.smiles!);
          const measurements: SimLabMeasurement[] = [
            { measured: true, name: "molecular weight", value: read.molecularWeight, unit: "g/mol", provenance: "rdkit" },
            { measured: true, name: "logP", value: read.logP, unit: "", provenance: "rdkit" },
            { measured: true, name: "polar surface area", value: read.polarSurfaceArea, unit: "A^2", provenance: "rdkit" },
            { measured: true, name: "rotatable bonds", value: read.rotatableBonds, unit: "", provenance: "rdkit" },
          ];
          const breaks = [...read.lipinskiBreaks, ...read.veberBreaks];
          if (breaks.length > 0) {
            return reject(stage, `breaks the oral-dosing rules: ${breaks.join("; ")}`, measurements);
          }
          return pass(stage, measurements);
        });
      }

      case "cached-online-db": {
        if (!engines.compounds) {
          return unavailable(stage, "no cached compound database available");
        }
        const names = candidate.compoundNames ?? [];
        if (names.length === 0) {
          return unavailable(stage, "the change names no compound to look up");
        }
        return attempt(stage, async () => {
          const found = await engines.compounds!(names);
          const hazards = found.flatMap((compound) => compound.hazards ?? []);
          if (hazards.length > 0) {
            return reject(stage, `the database lists hazards for this compound: ${hazards.join("; ")}`);
          }
          return pass(stage);
        });
      }

      case "monte-carlo": {
        if (!engines.simulate) {
          // The stage stays injected, because the stored report carries a
          // model's content but nothing saying how a change alters it. What it
          // must not do is pass quietly: the run would then show no trace that
          // the numbers were never run at all. A reading with no value and a
          // stated reason is the honest record, and the frozen contract has a
          // shape for exactly that.
          const aimedAt = context.targets[0];
          return {
            stage,
            verdict: "unavailable",
            reason: "the attempt supplied no numerical model to run",
            measurements: [
              {
                measured: false,
                name: aimedAt?.metric ?? "the attempt's target",
                value: null,
                unit: aimedAt?.unit ?? "",
                provenance: "not measured: no simulation model for this change",
              },
            ],
          };
        }
        return attempt(stage, async () => {
          const measurements: SimLabMeasurement[] = engines.simulate!().map((reading) => ({
            measured: true,
            name: reading.name,
            value: reading.value,
            unit: reading.unit,
            provenance: "monte-carlo",
          }));
          const missed = context.targets.find((target) => {
            const reading = measurements.find((item) => item.name === target.metric);
            return reading && typeof reading.value === "number" && !meetsTarget(target, reading.value);
          });
          if (missed) {
            const reading = measurements.find((item) => item.name === missed.metric);
            return reject(
              stage,
              `${missed.metric} came out at ${String(reading?.value)} ${missed.unit} against a target of ` +
                `${missed.comparator} ${missed.value} ${missed.unit}`,
              measurements
            );
          }
          return pass(stage, measurements);
        });
      }

      case "surrogate": {
        if (!engines.surrogate) {
          return unavailable(stage, "no surrogate model has been trained for this run");
        }
        return attempt(stage, async () => {
          const predicted = engines.surrogate!();
          if (!predicted) return unavailable(stage, "the surrogate would not predict this change");
          return {
            stage,
            verdict: "predicted-miss",
            targetId: predicted.targetId,
            predictedMargin: predicted.predictedMargin,
            surrogateUncertainty: predicted.surrogateUncertainty,
            unit: predicted.unit,
            surrogate: predicted.surrogate,
            measurements: [],
          };
        });
      }

      case "docking": {
        if (!labs.canDock || !engines.dock) {
          return unavailable(stage, "no docking lab (AutoDock Vina) on this machine");
        }
        if (!candidate.smiles) {
          return unavailable(stage, "the change carries no structure (no SMILES) to dock");
        }
        if (!candidate.receptorKey) {
          return unavailable(stage, "no receptor was named to dock against");
        }
        return attempt(stage, async () => {
          const docked = await engines.dock!(candidate.smiles!, candidate.receptorKey!);
          const target = context.targets.find((item) => /affinity/i.test(item.metric));
          const measurements: SimLabMeasurement[] = [
            {
              measured: true,
              name: target?.metric ?? "Binding affinity",
              value: docked.bestAffinity,
              unit: target?.unit ?? "kcal/mol",
              provenance: "docking",
            },
          ];
          if (target && !meetsTarget(target, docked.bestAffinity)) {
            return reject(
              stage,
              `docked at ${docked.bestAffinity} ${target.unit} against a target of ` +
                `${target.comparator} ${target.value} ${target.unit}`,
              measurements
            );
          }
          return pass(stage, measurements);
        });
      }

      default: {
        // The frozen contract's stages are exhausted above; this keeps that
        // true if one is ever added.
        const unreached: never = stage;
        return unavailable(unreached, "unknown stage");
      }
    }
  };
};
