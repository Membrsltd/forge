// How completely a candidate was tested, as distinct from how well it did.
//
// The explorer's score says how good the numbers were. It says nothing about
// how many numbers there were. A drug candidate whose structure parsed and
// nothing else scores 40 + 15 = 55; one that was parsed, docked, and matched
// against measured bioactivities, adverse-event reports and registered trials
// might also land near 55 on a weaker set of figures. They are not the same
// claim, and until now the report presented them identically: two scores out
// of a hundred, side by side, one resting on a single measurement and the
// other on five.
//
// This counts the checks. For each candidate it asks which checks apply to a
// candidate of that kind, which of those produced a number, and which did not,
// and reports the three lists plus the ratio. It is deliberately a count and
// not a second opinion: completeness of 100% means every check that could run
// did run, not that the answer is right.
//
// Two distinctions do real work here.
//
// A check that does not apply is not a gap. An invented molecule has no
// records in ChEMBL or openFDA because nobody has made it, so those lookups
// are excluded from its denominator rather than counted against it. Penalising
// a novel structure for the absence of records about a substance that does not
// exist would mark down exactly the candidates the tool exists to produce.
//
// A check the candidate never set up is a gap. A drug proposal that named no
// receptor was not docked, and that is a real hole in the evidence, not a
// neutral omission: it is why the denominator is "what applies to this kind of
// candidate" and not "what this candidate happened to ask for". Otherwise
// proposing less would score as being tested more.

import type { LabResults } from "../db.js";

export type CoverageCheck = {
  /** What was or was not measured, in words a reader can check. */
  label: string;
  /** Did this check produce a number? */
  satisfied: boolean;
};

export type CandidateCoverage = {
  /** Checks that produced a number. */
  measured: string[];
  /** Checks that apply to a candidate of this kind and produced nothing. */
  missing: string[];
  /** Checks excluded because they cannot apply, with the reason. */
  notApplicable: string[];
  /** measured / (measured + missing), as a whole percentage. */
  completeness: number;
  /**
   * The same thing in words, for a report that should not make a reader do
   * arithmetic to find out whether a figure rests on one measurement or five.
   */
  depth: "thorough" | "partial" | "thin";
};

const has = (real: Record<string, unknown>, key: string) => real[key] !== undefined && real[key] !== null;

/**
 * The checks that apply to a candidate, by domain.
 *
 * `novel` decides which database lookups belong in the denominator at all;
 * everything else is a fixed expectation for the domain, so a candidate that
 * supplied no input for a check is counted as missing it rather than excused.
 */
const checksFor = (
  domain: LabResults["domain"],
  real: Record<string, unknown>,
  novel: boolean,
  dynamicsRequested: boolean
): { checks: CoverageCheck[]; notApplicable: string[] } => {
  const notApplicable: string[] = [];
  const recordsExcluded = () => {
    notApplicable.push(
      "measured records (ChEMBL, openFDA, registered trials) — nothing has been measured on a structure nobody has made"
    );
  };

  switch (domain) {
    case "drug":
    case "biology": {
      const checks: CoverageCheck[] = [
        { label: "drug-likeness computed from the structure (RDKit)", satisfied: has(real, "qed") },
        { label: "binding affinity against a protein (docking)", satisfied: has(real, "bestAffinityKcalPerMol") },
      ];
      if (novel) recordsExcluded();
      else {
        checks.push(
          { label: "measured bioactivities (ChEMBL)", satisfied: has(real, "chemblActivities") },
          { label: "post-market adverse-event reports (openFDA)", satisfied: has(real, "faersReports") },
          { label: "registered clinical trials", satisfied: has(real, "trials") }
        );
      }
      return { checks, notApplicable };
    }
    case "chemistry": {
      const checks: CoverageCheck[] = [
        { label: "structure parsed as a valid molecule (RDKit)", satisfied: real.smilesParsed === true },
        { label: "molecular properties computed (RDKit)", satisfied: has(real, "qed") },
        { label: "material properties from the reference table", satisfied: real.materialFound === true },
      ];
      if (novel) recordsExcluded();
      else checks.push({ label: "measured bioactivities (ChEMBL)", satisfied: has(real, "chemblActivities") });
      return { checks, notApplicable };
    }
    case "physics": {
      const checks: CoverageCheck[] = [
        { label: "units and dimensions checked (SymPy)", satisfied: has(real, "dimensionsMatch") },
        { label: "computed value compared with the target", satisfied: has(real, "ratioActualOverTarget") },
      ];
      if (dynamicsRequested || has(real, "dynamicsKind")) {
        checks.push({ label: "time-domain dynamics simulated", satisfied: has(real, "dynamicsKind") });
      }
      return { checks, notApplicable };
    }
    case "circuit": {
      // A frequency sweep answers a different question from an operating
      // point, so whichever analysis the candidate asked for is the one it is
      // held to; it is not marked down for the two it did not ask for.
      const analysis = String(real.circuitAnalysis ?? "op");
      const checks: CoverageCheck[] =
        analysis === "ac"
          ? [
              { label: "frequency response solved", satisfied: has(real, "circuitSummary") },
              { label: "corner frequency measured", satisfied: has(real, "cornerFrequencyHz") },
            ]
          : analysis === "tran"
            ? [
                { label: "transient response solved", satisfied: has(real, "circuitSummary") },
                { label: "output voltage measured", satisfied: has(real, "vout") },
                { label: "output compared with the target voltage", satisfied: has(real, "targetVoltage") },
              ]
            : [
                { label: "operating point solved", satisfied: has(real, "vout") || has(real, "nodeVoltages") },
                { label: "output compared with the target voltage", satisfied: has(real, "targetVoltage") },
                { label: "power budget computed", satisfied: has(real, "totalPowerW") },
              ];
      return { checks, notApplicable };
    }
    case "business":
      return {
        checks: [
          { label: "market size modelled over thousands of trials", satisfied: has(real, "somMedian") },
          { label: "unit economics computed (LTV, CAC, payback)", satisfied: has(real, "ltvToCac") },
          { label: "competitors looked for in public filings (SEC EDGAR)", satisfied: has(real, "secFilings") },
        ],
        notApplicable,
      };
    case "math":
      return {
        checks: [
          { label: "equation solved symbolically", satisfied: has(real, "solved") },
          { label: "the claim the idea rests on put to the test", satisfied: has(real, "claimVerdict") },
          { label: "a relation searched for in the measurements", satisfied: has(real, "relationVerdict") },
        ],
        notApplicable,
      };
    case "engineering": {
      // Heat flow is the one genuinely optional check: a bracket has no
      // thermal problem, and inventing one to measure would not make the
      // bracket better understood. It counts only when the candidate set it up.
      const checks: CoverageCheck[] = [
        { label: "material properties resolved from the reference table", satisfied: has(real, "material") },
        {
          label: "structure sized (bending stress, deflection or buckling load)",
          satisfied: has(real, "safetyFactor") || has(real, "eulerCriticalLoadKN"),
        },
      ];
      if (has(real, "heatFlowW")) checks.push({ label: "conductive heat flow computed", satisfied: true });
      else notApplicable.push("conductive heat flow — this candidate describes no thermal path");
      if (dynamicsRequested || has(real, "dynamicsKind")) {
        checks.push({ label: "time-domain dynamics simulated", satisfied: has(real, "dynamicsKind") });
      }
      return { checks, notApplicable };
    }
    default:
      return { checks: [], notApplicable };
  }
};

/**
 * Work out how completely one candidate was tested.
 *
 * `failures` is folded in rather than read separately: a lab that was attempted
 * and crashed leaves the evidence exactly as thin as one that was never
 * attempted, and the candidate's completeness should say so. What went wrong
 * is already recorded against the candidate for anyone who wants the reason.
 */
export const measureCoverage = (args: {
  domain: LabResults["domain"];
  realNumbers: Record<string, unknown>;
  novel?: boolean;
  dynamicsRequested?: boolean;
}): CandidateCoverage => {
  const { checks, notApplicable } = checksFor(args.domain, args.realNumbers, args.novel === true, args.dynamicsRequested === true);
  const measured = checks.filter((check) => check.satisfied).map((check) => check.label);
  const missing = checks.filter((check) => !check.satisfied).map((check) => check.label);
  // Nothing applicable means nothing testable was proposed, which is the
  // thinnest evidence there is rather than an absence of information about it.
  const completeness = checks.length === 0 ? 0 : Math.round((measured.length / checks.length) * 100);
  const depth: CandidateCoverage["depth"] =
    checks.length === 0 || measured.length === 0 ? "thin" : completeness >= 100 ? "thorough" : completeness >= 50 ? "partial" : "thin";
  return { measured, missing, notApplicable, completeness, depth };
};

/**
 * One sentence a reader can act on, for the report.
 *
 * Says what was measured out of what could be, and names what is missing,
 * because "partial" on its own tells nobody which half they are holding.
 */
export const describeCoverage = (coverage: CandidateCoverage): string => {
  const total = coverage.measured.length + coverage.missing.length;
  if (total === 0) return "Nothing testable was proposed, so there is no evidence here either way.";
  const head = `Tested on ${coverage.measured.length} of ${total} checks that apply to it (${coverage.completeness}%).`;
  const tail = coverage.missing.length ? ` Not measured: ${coverage.missing.join("; ")}.` : "";
  return `${head}${tail}`;
};
