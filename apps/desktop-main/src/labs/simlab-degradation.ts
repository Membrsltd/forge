/**
 * What the Simulator Lab still does when a lab is missing.
 *
 * Docking is the usual casualty: AutoDock Vina has no Windows build, and on
 * other machines its packages are simply absent. A run in that state is not a
 * failed run. RDKit still measures the descriptors, and ChEMBL still supplies
 * a measured potency, so ligand efficiency and lipophilic efficiency are
 * measured as usual. Only the docking figures are missing, and they are
 * reported as missing rather than guessed, zeroed or quietly dropped.
 *
 * How this sits with the scorer: scoreMeasurements (simlab-honesty.ts) still
 * refuses an unmeasured entry handed to it, and that rule is not softened
 * here. This pipeline partitions first -- measured in one list, unmeasured
 * with their reasons in another -- and scores only the measured list, against
 * only the targets a measured entry answers. A target with nothing behind it
 * is reported in `unscoredTargets` with the reason, never scored as zero. So
 * a degraded run reports fully and never throws.
 *
 * When nothing at all was measured there is no score to report, and the run
 * ends through the honest stuck-stop (simlab-stop.ts), which says what would
 * have to change.
 *
 * Reuses probeLabs' capability report (simlab-caps.ts), the efficiencies
 * (efficiency.ts) and the honesty checks (simlab-honesty.ts). A's types in
 * simlab/types.ts are unchanged, and no IPC is added.
 */
import type { ChemblBioactivity } from "./biomed.js";
import { efficiencyMeasurements } from "./efficiency.js";
import type { CheminfoResult, LabCapabilities } from "./lab-runner.js";
import { simLabLabsFromProbe, type SimLabLabReport } from "./simlab-caps.js";
import { scoreMeasurements, validateMeasurement } from "./simlab-honesty.js";
import { stuckStop, type AttemptOutcome, type SimLabStuckStop } from "./simlab-stop.js";
import type {
  SimLabBudgetsUsed,
  SimLabCaps,
  SimLabInventedCompound,
  SimLabMeasurement,
  SimLabTarget,
  SimLabTargetDistance,
} from "../simlab/types.js";

/** The packages docking needs, in the order a reader should install them. */
const DOCKING_PACKAGES = ["vina", "openbabel", "meeko"] as const;

/**
 * What a docking-dependent figure says when docking could not run. One
 * wording for every such figure, so a reader is never left to work out
 * whether "vina" and "docking" are the same gap.
 */
export const DOCKING_NOT_MEASURED = "not measured: AutoDock Vina not installed" as const;

/** A docking figure this run wanted, with the value if docking actually ran. */
export type DockingRequest = { name: string; unit: string; value?: number };

/** What a degraded run produced. */
export type DegradedRun = {
  /** Everything a lab and a database between them measured. Safe to score. */
  measured: SimLabMeasurement[];
  /**
   * Everything nothing measured, each with its "not measured: <reason>".
   * Kept apart so the scorer is never handed one, and never thinned out: a
   * figure that is missing stays listed as missing.
   */
  unmeasured: SimLabMeasurement[];
  /** Distances for the targets a measured figure answered. */
  distances: SimLabTargetDistance[];
  /** Ids of the targets that were scored. */
  scoredTargets: string[];
  /** Targets with nothing measured behind them, and why. Never scored as zero. */
  unscoredTargets: { targetId: string; reason: string }[];
  /** What this machine can and cannot run, with the real reasons. */
  labs: SimLabLabReport;
  /** What the measured figures rest on, in words. */
  sources: { rdkit: string; chembl: string } | Record<string, never>;
  /** Present when the compound was invented here, label intact. */
  invented?: SimLabInventedCompound;
  /** Present only when nothing was measured: the honest stuck-stop. */
  stop?: SimLabStuckStop;
};

/**
 * Why a docking figure is missing, naming the package rather than the lab:
 * "vina not installed" tells a reader what to install, where "docking not
 * installed" does not. Falls back to the capability report's own reason when
 * the packages are all present and docking is off for another reason (on
 * Windows that reason is the missing Vina build).
 */
const dockingNotMeasured = (probe: LabCapabilities, labs: SimLabLabReport): string => {
  // Docking rests on AutoDock Vina whichever way it is unavailable: the pip
  // package is missing, or the machine is Windows, where there is no build to
  // install. A figure says the same either way, naming the tool a reader would
  // go and get rather than the pip name or the platform. The lab's own reason
  // in the capability report still names the package and the probe's error,
  // for someone fixing the install; this is the wording on a figure.
  if (!probe.vina) return DOCKING_NOT_MEASURED;
  const missingPackage = DOCKING_PACKAGES.find((pack) => !probe[pack as keyof LabCapabilities]);
  if (missingPackage) return `not measured: ${missingPackage} not installed`;
  const reported = labs.labsMissing.find((m) => m.lab === "docking")?.reason;
  return `not measured: ${reported ?? "the docking lab is unavailable and the probe gave no reason"}`;
};

/**
 * Runs the reporting half of a Simulator Lab attempt with whatever labs are
 * available, and reports what is missing as missing.
 *
 * `dockingMeasurements` are the figures this attempt wanted from docking; a
 * value is given only when docking ran. `attempts`, `budgetsUsed` and `caps`
 * are passed through to the stuck-stop, used only when nothing was measured.
 */
export const runWithDegradation = (input: {
  probe: LabCapabilities;
  platform?: NodeJS.Platform;
  cheminfo: CheminfoResult;
  chembl: ChemblBioactivity | null | undefined;
  dockingMeasurements?: readonly DockingRequest[];
  targets: readonly SimLabTarget[];
  attempts: readonly AttemptOutcome[];
  budgetsUsed: SimLabBudgetsUsed;
  caps: SimLabCaps;
  invented?: { name: string; smiles?: string };
}): DegradedRun => {
  const labs = simLabLabsFromProbe(input.probe, input.platform);
  const dockingAvailable = labs.labsAvailable.includes("docking");
  const cheminfoAvailable = labs.labsAvailable.includes("cheminfo");

  const measured: SimLabMeasurement[] = [];
  const unmeasured: SimLabMeasurement[] = [];

  // The RDKit descriptors. Available whenever the cheminfo lab is, which does
  // not depend on docking in any way.
  if (cheminfoAvailable) {
    measured.push(
      validateMeasurement(
        { measured: true, name: "heavy atoms", value: input.cheminfo.heavyAtoms, unit: "atoms", provenance: "cheminfo" },
        "heavy atoms"
      ),
      validateMeasurement(
        { measured: true, name: "Crippen logP", value: input.cheminfo.logP, unit: "log units", provenance: "cheminfo" },
        "Crippen logP"
      )
    );
  } else {
    const reason = labs.labsMissing.find((m) => m.lab === "cheminfo")?.reason ?? "the cheminfo lab is unavailable";
    // The efficiencies need these descriptors, so they are missing too. Both
    // are listed rather than left out: a figure nobody has is still a figure
    // the reader asked for.
    for (const name of ["heavy atoms", "Crippen logP", "ligand efficiency", "lipophilic efficiency"]) {
      unmeasured.push(validateMeasurement({ measured: false, name, provenance: `not measured: ${reason}` }, name));
    }
  }

  // The efficiencies, from the descriptors and the ChEMBL potency. An
  // invented compound has no measured potency, so these come back unmeasured
  // with that reason, and the compound keeps its label.
  const efficiency = cheminfoAvailable
    ? efficiencyMeasurements({ cheminfo: input.cheminfo, chembl: input.chembl, invented: input.invented })
    : null;
  if (efficiency) {
    measured.push(...efficiency.measured);
    unmeasured.push(...efficiency.unmeasured);
  }

  // The docking figures.
  for (const request of input.dockingMeasurements ?? []) {
    if (dockingAvailable && request.value !== undefined) {
      measured.push(
        validateMeasurement(
          { measured: true, name: request.name, value: request.value, unit: request.unit, provenance: "docking" },
          request.name
        )
      );
    } else {
      unmeasured.push(
        validateMeasurement({ measured: false, name: request.name, provenance: dockingNotMeasured(input.probe, labs) }, request.name)
      );
    }
  }

  // Score only the targets a measured figure answers. A target with nothing
  // behind it is reported with the reason, so scoreMeasurements is never
  // asked to judge an absence.
  const measuredNames = new Set(measured.filter((m) => m.measured).map((m) => m.name));
  const scorable = input.targets.filter((t) => measuredNames.has(t.metric));
  const unscoredTargets = input.targets
    .filter((t) => !measuredNames.has(t.metric))
    .map((t) => {
      const missing = unmeasured.find((m) => m.name === t.metric);
      return {
        targetId: t.id,
        reason: missing && !missing.measured ? missing.provenance : `not measured: nothing in this run measured "${t.metric}"`,
      };
    });

  const distances = scorable.length > 0 ? scoreMeasurements(measured, scorable) : [];

  const invented = efficiency?.inventedCompound;
  const sources = efficiency?.sources ?? {};

  // Nothing measured at all: there is no score to report, so say why the run
  // is over instead of reporting an empty one as though it were a result.
  const stop =
    measured.length === 0
      ? stuckStop({
          attempts: input.attempts,
          budgetsUsed: input.budgetsUsed,
          caps: input.caps,
          labs,
          notMeasured: unmeasured.filter((m) => !m.measured).map((m) => (m.measured ? "" : m.provenance)),
          targetsWithoutData: unscoredTargets,
          invented: invented ? [invented] : undefined,
        }) ?? undefined
      : undefined;

  return {
    measured,
    unmeasured,
    distances,
    scoredTargets: distances.map((d) => d.targetId),
    unscoredTargets,
    labs,
    sources,
    ...(invented ? { invented } : {}),
    ...(stop ? { stop } : {}),
  };
};
