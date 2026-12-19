/**
 * Searching real chemistry, rather than a model of it.
 *
 * The model search answers an engineering question: what would you have to
 * hold, and how surely, for the numbers to work. It cannot answer the
 * scientific one, because its inputs are ranges a language model wrote. This
 * answers the scientific one from measurements other people published: given a
 * target, what molecules have ever been shown to hit it, how hard, and are any
 * of them the kind of thing a person could swallow.
 *
 * Two kinds of number come out of this, and they are not the same kind:
 *
 * - Potency is MEASURED. Someone ran the assay, got the figure, and published
 *   it; the candidate carries the journal and year so a reader can go and look.
 * - Everything RDKit reports is COMPUTED from the structure — a well-founded
 *   calculation, not an observation. Molecular weight is arithmetic on a
 *   formula; a blood-brain-barrier figure is a prediction.
 *
 * Both are worth having and collapsing them would be a lie, so provenance says
 * which is which on every measurement below.
 */
import type { ChemblCandidate } from "../labs/biomed.js";
import type { CheminfoResult } from "../labs/lab-runner.js";
import type { SimLabNotMeasured } from "./types.js";

export type MoleculeProposal = {
  change: string;
  why: string;
  candidate: ChemblCandidate;
};

/**
 * Real molecules as changes to try, most potent first.
 *
 * The words name the molecule, what was measured, and where it was published,
 * because "use CHEMBL525247" on its own asks a reader to take it on trust.
 */
export const proposeMolecules = (
  candidates: readonly ChemblCandidate[],
  targetName: string
): MoleculeProposal[] =>
  candidates.map((candidate) => ({
    change: `Use ${candidate.chemblId}, measured at ${candidate.potencyNm} nM against ${targetName}`,
    why:
      `Its ${candidate.measurement} against ${targetName} was measured at ${candidate.potencyNm} nM` +
      (candidate.paper.journal
        ? ` and published in ${candidate.paper.journal}${candidate.paper.year ? ` (${candidate.paper.year})` : ""}`
        : "") +
      (candidate.ligandEfficiency === null
        ? "."
        : `, at a ligand efficiency of ${candidate.ligandEfficiency}.`),
    candidate,
  }));

/*
 * Discriminated on a boolean, not on whether the value is null.
 *
 * The web build compiles against an Electron shim with strict off, where a
 * null check narrows nothing: a caller writing `m.value === null ? … : …`
 * still saw the whole provenance union in both branches, so "cheminfo" turned
 * up where only a not-measured reason belongs. A `measured` flag narrows under
 * either setting, and says in the type what the null was standing in for.
 */
export type MoleculeMeasurement =
  | {
      measured: true;
      name: string;
      value: number;
      unit: string;
      /**
       * The lab vocabulary, not a word of this file's own: "bioactivity" is a
       * ChEMBL assay someone ran, "cheminfo" a figure RDKit computed here.
       */
      provenance: "bioactivity" | "cheminfo";
    }
  | {
      measured: false;
      name: string;
      value: null;
      unit: string;
      /**
       * Why no number: nobody published one. Never rounded to a figure.
       *
       * The lab's own type, which insists the reason is not empty — a bare
       * "not measured:" would be the same silence this exists to break.
       */
      provenance: SimLabNotMeasured;
    };

/** What a molecule does to something it is not meant to hit. */
export type OffTarget = {
  /** What it is, in words a reader knows: "COX-1", not "CHEMBL221". */
  name: string;
  /** The published figure, or null when nobody has measured it. */
  potencyNm: number | null;
  paper?: { journal: string; year: number | null };
};

/**
 * How much a molecule prefers its target to the thing it must avoid.
 *
 * Reported as "how many times weaker on the off-target", because that is the
 * number the family is argued over and the direction a reader expects: bigger
 * is safer. Null when the off-target was never measured, which is not a large
 * number and must never be stored as one.
 */
export const selectivityFold = (onTargetNm: number, offTarget: OffTarget): number | null => {
  if (offTarget.potencyNm === null || !Number.isFinite(offTarget.potencyNm)) return null;
  if (!Number.isFinite(onTargetNm) || onTargetNm <= 0) return null;
  return offTarget.potencyNm / onTargetNm;
};

/**
 * Everything known about a candidate, as measurements the lab can score.
 *
 * Potency comes first because it is the only observed quantity here. The rest
 * follow from the structure, and are marked as computed.
 */
export const measureMolecule = (
  candidate: ChemblCandidate,
  chem: CheminfoResult,
  targetName: string,
  offTarget?: OffTarget
): MoleculeMeasurement[] => [
  {
    measured: true,
    name: `${candidate.measurement} against ${targetName}`,
    value: candidate.potencyNm,
    unit: "nM",
    provenance: "bioactivity",
  },
  /*
   * Selectivity, whenever an off-target was named — as a figure when someone
   * published one, and as an explicit absence when nobody did.
   *
   * The absence is the point. The most potent COX-2 inhibitors in ChEMBL have
   * no COX-1 figure at all, so a search that let silence pass would rank them
   * top and say nothing about the one property this family is judged on. Here
   * the gap arrives as a target the run could not measure, which the lab
   * already keeps apart from a target it measured and missed.
   */
  ...(offTarget
    ? [
        ((): MoleculeMeasurement => {
          const fold = selectivityFold(candidate.potencyNm, offTarget);
          return fold === null
            ? {
                measured: false as const,
                name: `Selectivity over ${offTarget.name}`,
                value: null,
                unit: "fold",
                provenance: `not measured: no published ${offTarget.name} measurement for ${candidate.chemblId}` as SimLabNotMeasured,
              }
            : {
                measured: true as const,
                name: `Selectivity over ${offTarget.name}`,
                value: fold,
                unit: "fold",
                provenance: "bioactivity" as const,
              };
        })(),
      ]
    : []),
  { measured: true, name: "Drug-likeness (QED)", value: chem.qedDrugLikeness, unit: "", provenance: "cheminfo" },
  { measured: true, name: "Molecular weight", value: chem.molecularWeight, unit: "g/mol", provenance: "cheminfo" },
  { measured: true, name: "Lipophilicity (cLogP)", value: chem.logP, unit: "", provenance: "cheminfo" },
  { measured: true, name: "Polar surface area", value: chem.polarSurfaceArea, unit: "A^2", provenance: "cheminfo" },
  /*
   * Counts, not lists, so they can be compared against a target of zero. The
   * names themselves are in the attempt's own words, where a reader can see
   * which rule was broken rather than only how many.
   */
  {
    measured: true,
    name: "Oral absorption rule breaks",
    value: chem.lipinskiBreaks.length + chem.veberBreaks.length,
    unit: "",
    provenance: "cheminfo",
  },
  { measured: true, name: "Structural alerts", value: chem.structuralAlerts.length, unit: "", provenance: "cheminfo" },
];

/**
 * What a candidate looks like in one line, for the attempt's reasoning.
 *
 * Says plainly when a rule was broken or an alert fired, because a count of
 * two tells a reader something is wrong but not what to do about it.
 */
export const describeMolecule = (chem: CheminfoResult, offTarget?: OffTarget, onTargetNm?: number): string => {
  const parts: string[] = [];
  const breaks = [...chem.lipinskiBreaks, ...chem.veberBreaks];
  parts.push(
    breaks.length === 0
      ? "Breaks no oral absorption rule"
      : `Breaks ${breaks.length === 1 ? "an oral absorption rule" : "oral absorption rules"}: ${breaks.join("; ")}`
  );
  if (chem.structuralAlerts.length > 0) {
    parts.push(
      `carries ${chem.structuralAlerts.length === 1 ? "a structural alert" : "structural alerts"}: ` +
        chem.structuralAlerts.map((a) => `${a.name} (${a.catalog})`).join("; ")
    );
  }
  // Only worth saying for a target in the brain, but harmless either way, and
  // it is a prediction rather than a measurement, so it is worded as one.
  parts.push(
    chem.likelyCrossesBloodBrainBarrier
      ? `predicted to cross the blood-brain barrier (logBB ${chem.predictedLogBb.toFixed(2)})`
      : `not predicted to cross the blood-brain barrier (logBB ${chem.predictedLogBb.toFixed(2)})`
  );
  /*
   * Said last and said plainly, because it is the sentence a reader of this
   * family needs most and the one a figure-shaped summary would bury.
   */
  if (offTarget) {
    const fold = onTargetNm === undefined ? null : selectivityFold(onTargetNm, offTarget);
    parts.push(
      fold === null
        ? `selectivity over ${offTarget.name} is unknown — nobody has published a ${offTarget.name} measurement for it`
        : `${Math.round(fold)}x weaker on ${offTarget.name}`
    );
  }
  return `${parts.join(", ")}.`;
};
