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

export type MoleculeMeasurement = {
  name: string;
  value: number;
  unit: string;
  /** "chembl" for an assay someone ran; "rdkit" for a figure computed here. */
  provenance: "chembl" | "rdkit";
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
  targetName: string
): MoleculeMeasurement[] => [
  {
    name: `${candidate.measurement} against ${targetName}`,
    value: candidate.potencyNm,
    unit: "nM",
    provenance: "chembl",
  },
  { name: "Drug-likeness (QED)", value: chem.qedDrugLikeness, unit: "", provenance: "rdkit" },
  { name: "Molecular weight", value: chem.molecularWeight, unit: "g/mol", provenance: "rdkit" },
  { name: "Lipophilicity (cLogP)", value: chem.logP, unit: "", provenance: "rdkit" },
  { name: "Polar surface area", value: chem.polarSurfaceArea, unit: "A^2", provenance: "rdkit" },
  /*
   * Counts, not lists, so they can be compared against a target of zero. The
   * names themselves are in the attempt's own words, where a reader can see
   * which rule was broken rather than only how many.
   */
  {
    name: "Oral absorption rule breaks",
    value: chem.lipinskiBreaks.length + chem.veberBreaks.length,
    unit: "",
    provenance: "rdkit",
  },
  { name: "Structural alerts", value: chem.structuralAlerts.length, unit: "", provenance: "rdkit" },
];

/**
 * What a candidate looks like in one line, for the attempt's reasoning.
 *
 * Says plainly when a rule was broken or an alert fired, because a count of
 * two tells a reader something is wrong but not what to do about it.
 */
export const describeMolecule = (chem: CheminfoResult): string => {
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
  return `${parts.join(", ")}.`;
};
