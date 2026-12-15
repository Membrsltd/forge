// Autonomous candidate explorer. Given an idea and the domain picked by the
// realworld stage, this asks the AI to propose many diverse candidate
// approaches (up to ~8 per round), then runs REAL lab tools against each
// candidate individually (not AI opinion), scores them on actual tool output,
// picks the top performers, and asks the AI to generate refined variants of
// those for a second round. The point is to explore the solution space the
// way a lab would — simulate a lot of things and surface what actually works
// — rather than relying on a single AI narrative.

import type { ParsedIdeaInput, LabResults } from "../db.js";
import { measureCoverage, type CandidateCoverage } from "./candidate-coverage.js";
import { fetchChemblBioactivity, fetchClinicalTrials } from "./biomed.js";
import { fetchOpenFda, fetchSecEdgar } from "./external-data.js";
import {
  listTargets,
  probeLabs,
  runAlphaFoldDock,
  runBeamBending,
  runCheminfo,
  runCircuit,
  runColumnBuckling,
  runDock,
  runHeatConduction,
  runBoltz2,
  runCircuitDynamic,
  runMarketSize,
  runMaterialLookup,
  runMathConjecture,
  runMathDiscover,
  runMathSolve,
  runPhysicsCheck,
  runUnitEconomics,
  runUniprotSequence,
  type TargetSite,
} from "./lab-runner.js";

type LLMClient = { chat: (messages: any, options?: any) => Promise<string> };

/**
 * Everything the explorer reaches for outside itself: the Python labs and the
 * public databases. Collected here so a caller can hand over substitutes.
 *
 * The explorer is the one part of Forge that cannot be checked by reading it.
 * Its behaviour is a loop over proposals, measurements, scores and a second
 * round seeded from the first, and whether that loop does what it should
 * depends on how those pieces fit together rather than on any one of them.
 * Until this existed the only way to find out was to run a real analysis with
 * an API key, RDKit, Vina and a network, which is why nothing tested it. With
 * the tools injectable the whole engine runs offline in milliseconds against
 * fakes, so the scoring, the ranking, the de-duplication, the round-two
 * seeding and the novelty guard can all be pinned.
 *
 * Every member is the real function's own type, so a substitute that returns
 * the wrong shape is a compile error rather than a test that passes while the
 * product is broken.
 */
export type ExplorerLabs = {
  listTargets: typeof listTargets;
  probeLabs: typeof probeLabs;
  runCheminfo: typeof runCheminfo;
  runDock: typeof runDock;
  runAlphaFoldDock: typeof runAlphaFoldDock;
  runMaterialLookup: typeof runMaterialLookup;
  runPhysicsCheck: typeof runPhysicsCheck;
  runCircuit: typeof runCircuit;
  runCircuitDynamic: typeof runCircuitDynamic;
  runMarketSize: typeof runMarketSize;
  runUnitEconomics: typeof runUnitEconomics;
  runMathSolve: typeof runMathSolve;
  runMathConjecture: typeof runMathConjecture;
  runMathDiscover: typeof runMathDiscover;
  runBeamBending: typeof runBeamBending;
  runColumnBuckling: typeof runColumnBuckling;
  runHeatConduction: typeof runHeatConduction;
  runBoltz2: typeof runBoltz2;
  runUniprotSequence: typeof runUniprotSequence;
  fetchChemblBioactivity: typeof fetchChemblBioactivity;
  fetchClinicalTrials: typeof fetchClinicalTrials;
  fetchOpenFda: typeof fetchOpenFda;
  fetchSecEdgar: typeof fetchSecEdgar;
};

/** The real tools. What a run uses unless a caller says otherwise. */
export const realLabs: ExplorerLabs = {
  listTargets,
  probeLabs,
  runCheminfo,
  runDock,
  runAlphaFoldDock,
  runMaterialLookup,
  runPhysicsCheck,
  runCircuit,
  runCircuitDynamic,
  runMarketSize,
  runUnitEconomics,
  runMathSolve,
  runMathConjecture,
  runMathDiscover,
  runBeamBending,
  runColumnBuckling,
  runHeatConduction,
  runBoltz2,
  runUniprotSequence,
  fetchChemblBioactivity,
  fetchClinicalTrials,
  fetchOpenFda,
  fetchSecEdgar,
};

export type ExplorerCandidate = {
  id: string;
  round: number;
  parentId?: string;
  title: string;
  rationale: string;
  domain: LabResults["domain"];
  score: number;
  outcomes: string[];
  realNumbers: Record<string, unknown>;
  failures?: string[];
  /**
   * True when the structure was invented here rather than taken from a known
   * compound. The measurements on it are real — RDKit parsed it, docking
   * scored it — but nobody has made or tested the substance, so the report
   * must present it as a computational prediction and never as a finding.
   */
  novel?: boolean;
  /** The structure itself, so a reader can check or synthesise what was proposed. */
  smiles?: string;
  /**
   * How completely this candidate was tested, which is a different question
   * from how well it scored. Two candidates on the same score are not making
   * the same claim if one rests on a single measurement and the other on five.
   */
  tested: CandidateCoverage;
  /**
   * How this candidate came about: proposed fresh in a round, refined from one
   * earlier candidate, or combined from two.
   */
  origin: "proposed" | "refined" | "crossover";
  /**
   * For a crossover, the two candidates it was combined from. `parentId` holds
   * the single parent of a refinement; a crossover has no single parent, so it
   * records both here and leaves that field empty.
   */
  parentIds?: string[];
  /** For a crossover, what it took from each parent, in the same order. */
  inherited?: string[];
};

export type ExplorerReport = {
  message: string;
  rounds: number;
  attempted: number;
  candidates: ExplorerCandidate[];
  topCandidate?: ExplorerCandidate;
  /**
   * One entry per secondary domain that produced candidates, each ranked only
   * against the others in its own domain. Absent when none ran.
   */
  secondary?: {
    domain: NonNullable<LabResults["domain"]>;
    attempted: number;
    topCandidateId?: string;
    candidates: ExplorerCandidate[];
  }[];
};

const parseJsonLoose = <T>(reply: string): T => {
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON in reply");
  return JSON.parse(match[0]) as T;
};

const clampScore = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

const idOf = (round: number, index: number) => `r${round}c${index + 1}`;

/**
 * Shorten to a length without cutting a word in half.
 *
 * A plain slice at 240 characters chopped these mid-word, so the interface
 * showed candidates ending "...before condensation, improvin" and "...desert
 * studio, Phoenix" with no mark that anything had been removed. A sentence
 * that simply stops reads as a glitch, or worse, as the analysis having run
 * out of something to say. Prefer the last sentence that fits; failing that
 * the last word, and say plainly that there is more by ending with a single
 * character rather than inventing a "show more" control for text the reader
 * cannot ask for anyway.
 */
export const trimToWord = (text: string, limit: number): string => {
  const clean = text.trim();
  if (clean.length <= limit) return clean;
  // Keep room for the ellipsis itself, so the result never exceeds the limit.
  const head = clean.slice(0, Math.max(0, limit - 1));
  const sentenceEnd = Math.max(head.lastIndexOf(". "), head.lastIndexOf("; "));
  // Only end on a sentence when that keeps most of the text; otherwise a short
  // first sentence would throw away almost everything the limit allowed.
  if (sentenceEnd > limit * 0.6) return head.slice(0, sentenceEnd + 1);
  const wordEnd = head.lastIndexOf(" ");
  return `${(wordEnd > 0 ? head.slice(0, wordEnd) : head).replace(/[,;:\s]+$/, "")}…`;
};

// --------------- scoring per domain

const scoreDrug = (realNumbers: Record<string, unknown>, outcomes: string[]): number => {
  let score = 40;
  const dock = Number(realNumbers.bestAffinityKcalPerMol);
  if (Number.isFinite(dock)) {
    // -9 kcal/mol is strong, -6 is mediocre, -4 is weak.
    if (dock <= -9) score += 30;
    else if (dock <= -7) score += 20;
    else if (dock <= -5) score += 10;
    outcomes.push(`Vina best affinity ${dock} kcal/mol`);
  }
  const qed = Number(realNumbers.qed);
  if (Number.isFinite(qed)) {
    score += qed >= 0.67 ? 15 : qed >= 0.4 ? 8 : 0;
    outcomes.push(`QED ${qed}`);
  }
  const lipinskiBreaks = Number(realNumbers.lipinskiBreaks ?? 0);
  if (lipinskiBreaks > 1) score -= 10;
  const chemblActivities = Number(realNumbers.chemblActivities);
  if (Number.isFinite(chemblActivities) && chemblActivities > 0) {
    score += 10;
    outcomes.push(`${chemblActivities} measured bioactivities in ChEMBL`);
  }
  const faers = Number(realNumbers.faersReports);
  if (Number.isFinite(faers) && faers > 0) {
    score += 5;
    outcomes.push(`${faers.toLocaleString("en-GB")} FAERS reports (post-market real-world data)`);
  }
  const trials = Number(realNumbers.trials);
  if (Number.isFinite(trials) && trials > 0) outcomes.push(`${trials} trials on ClinicalTrials.gov`);
  return clampScore(score);
};

const scorePhysics = (realNumbers: Record<string, unknown>, outcomes: string[]): number => {
  let score = 40;
  const dimsOk = Boolean(realNumbers.dimensionsMatch);
  const ratio = Number(realNumbers.ratioActualOverTarget);
  if (dimsOk) score += 20;
  else score -= 20;
  if (Number.isFinite(ratio)) {
    const deviation = Math.abs(ratio - 1);
    if (deviation < 0.1) { score += 30; outcomes.push("formula matches target within 10%"); }
    else if (deviation < 0.5) { score += 15; outcomes.push(`formula within 2× of target (ratio ${ratio})`); }
    else { score -= 15; outcomes.push(`formula off by ${ratio}× — real-world won't match target`); }
  }
  return clampScore(score);
};

const scoreCircuit = (realNumbers: Record<string, unknown>, outcomes: string[]): number => {
  let score = 50;
  const vout = Number(realNumbers.vout);
  const target = Number(realNumbers.targetVoltage);
  if (Number.isFinite(vout) && Number.isFinite(target)) {
    const err = Math.abs(vout - target) / Math.max(Math.abs(target), 0.1);
    if (err < 0.05) { score += 30; outcomes.push(`Vout within 5% of ${target}V (${vout}V)`); }
    else if (err < 0.2) { score += 10; outcomes.push(`Vout within 20% of target`); }
    else { score -= 15; outcomes.push(`Vout off target (${vout}V vs ${target}V)`); }
  }
  const power = Number(realNumbers.totalPowerW);
  if (Number.isFinite(power) && power > 500) { score -= 25; outcomes.push(`unrealistic total power ${power}W — likely bad netlist`); }
  return clampScore(score);
};

const scoreBusiness = (realNumbers: Record<string, unknown>, outcomes: string[]): number => {
  let score = 40;
  const ratio = Number(realNumbers.ltvToCac);
  if (Number.isFinite(ratio)) {
    if (ratio >= 3) { score += 30; outcomes.push(`LTV/CAC ${ratio} (healthy)`); }
    else if (ratio >= 1.5) { score += 10; outcomes.push(`LTV/CAC ${ratio} (risky)`); }
    else { score -= 20; outcomes.push(`LTV/CAC ${ratio} (underwater)`); }
  }
  const payback = Number(realNumbers.paybackMonths);
  if (Number.isFinite(payback)) {
    if (payback <= 12) score += 15;
    else if (payback <= 24) score += 5;
    else score -= 10;
    outcomes.push(`payback ${payback} months`);
  }
  const somMedian = Number(realNumbers.somMedian);
  if (Number.isFinite(somMedian) && somMedian > 0) outcomes.push(`SOM median ${somMedian.toLocaleString("en-GB")}`);
  return clampScore(score);
};

const scoreMath = (realNumbers: Record<string, unknown>, outcomes: string[]): number => {
  let score = 50;
  if (realNumbers.solved === true) { score += 30; outcomes.push("equation solved analytically"); }
  const n = Number(realNumbers.sampleSizePerArm);
  if (Number.isFinite(n)) {
    if (n <= 100) { score += 20; outcomes.push(`feasible trial: n=${n} per arm`); }
    else if (n <= 500) { score += 5; outcomes.push(`moderate trial: n=${n} per arm`); }
    else { score -= 10; outcomes.push(`very large trial needed: n=${n} per arm`); }
  }
  return clampScore(score);
};

const scoreEngineering = (realNumbers: Record<string, unknown>, outcomes: string[]): number => {
  let score = 40;
  const safety = Number(realNumbers.safetyFactor);
  if (Number.isFinite(safety)) {
    if (safety >= 2) { score += 30; outcomes.push(`safety factor ${safety} (safe)`); }
    else if (safety >= 1.3) { score += 10; outcomes.push(`safety factor ${safety} (marginal)`); }
    else { score -= 25; outcomes.push(`safety factor ${safety} (fails)`); }
  }
  const deflection = Number(realNumbers.deflectionMm);
  if (Number.isFinite(deflection) && deflection < 20) score += 10;
  return clampScore(score);
};

// --------------- run lab tools for one candidate

/** True when the model marked a proposal as a structure of its own invention. */
export const isInvented = (proposal: { novel?: unknown } | null | undefined): boolean =>
  proposal?.novel === true || proposal?.novel === "true";

const runLabsForCandidate = async (
  candidate: { data: any; domain: LabResults["domain"]; targets: TargetSite[]; novel?: boolean },
  options: { pythonPath?: string; signal?: AbortSignal; probe?: { canNgspice?: boolean }; labs: ExplorerLabs }
): Promise<{ real: Record<string, unknown>; failures: string[] }> => {
  const real: Record<string, unknown> = {};
  const failures: string[] = [];
  // Unpacked under the names the body already uses, so which tool each branch
  // reaches for is still readable as a call and the injection adds no noise to
  // the measurements themselves. These deliberately shadow the imports above.
  const {
    runCheminfo,
    runDock,
    runAlphaFoldDock,
    runMaterialLookup,
    runPhysicsCheck,
    runCircuit,
    runCircuitDynamic,
    runMarketSize,
    runUnitEconomics,
    runMathSolve,
    runMathConjecture,
    runMathDiscover,
    runBeamBending,
    runColumnBuckling,
    runHeatConduction,
    fetchChemblBioactivity,
    fetchClinicalTrials,
    fetchOpenFda,
    fetchSecEdgar,
  } = options.labs;

  /**
   * Biology is run down the drug path on purpose.
   *
   * A pathway claim only becomes testable once something acts on it, so a
   * biology candidate carries a molecule and a protein exactly as a drug
   * candidate does, and earns its score from the same docking and RDKit
   * measurements rather than from the AI's own description of itself.
   */
  if (candidate.domain === "drug" || candidate.domain === "biology") {
    const smiles = String(candidate.data?.smiles ?? "").trim();
    const name = String(candidate.data?.name ?? "").trim();
    const receptorKey = String(candidate.data?.receptor_key ?? "").trim();
    if (smiles) {
      try {
        const cheminfo = await runCheminfo(smiles, { pythonPath: options.pythonPath, signal: options.signal });
        real.qed = cheminfo.qedDrugLikeness;
        real.logP = cheminfo.logP;
        real.lipinskiBreaks = cheminfo.lipinskiBreaks?.length ?? 0;
      } catch (error) {
        failures.push(`cheminfo: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
      const ligandSmiles = smiles.split(".").sort((a, b) => b.length - a.length)[0];
      if (receptorKey && candidate.targets.some((target) => target.key === receptorKey)) {
        try {
          const dock = await runDock(ligandSmiles, receptorKey, { pythonPath: options.pythonPath, signal: options.signal });
          real.bestAffinityKcalPerMol = dock.bestAffinity;
          real.receptorLabel = dock.target.label;
          real.receptorSource = "bundled";
        } catch (error) {
          failures.push(`dock: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
        }
      } else {
        // AlphaFold fallback: if the AI gave us a UniProt accession or protein name
        // that isn't one of the 5 bundled receptors, download the AlphaFold-predicted
        // structure and dock against it. Unlocks ANY protein target.
        const alphafoldTarget = String(candidate.data?.alphafold_target ?? candidate.data?.uniprot ?? candidate.data?.protein ?? "").trim();
        if (alphafoldTarget) {
          try {
            const dock = await runAlphaFoldDock({ smiles: ligandSmiles, target: alphafoldTarget }, { pythonPath: options.pythonPath, signal: options.signal });
            real.bestAffinityKcalPerMol = dock.bestAffinity;
            real.receptorLabel = dock.target.label;
            real.receptorSource = "alphafold";
            real.receptorUniprot = dock.target.uniprot;
            // Kept so the Boltz-2 verification pass can re-score this exact
            // ligand without re-deriving it from the AI's proposal.
            real.smiles = ligandSmiles;
          } catch (error) {
            failures.push(`alphafold_dock: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
          }
        }
      }
    }
    // Records are looked up by name, and a name only identifies a molecule
    // that exists. An invented structure is usually named after its parent
    // ("celecoxib sulfone analogue"), so a lookup would hand it the parent's
    // bioactivities, trials and two million adverse-event reports: real
    // numbers, about a different molecule. Nothing has been measured on a
    // structure nobody has made, and the record says so by being empty.
    if (name && !candidate.novel) {
      try {
        const chembl = await fetchChemblBioactivity(name, { signal: options.signal });
        if (chembl) real.chemblActivities = chembl.activityCount;
      } catch {}
      try {
        const fda = await fetchOpenFda(name, { signal: options.signal });
        if (fda?.adverse?.totalReports !== undefined) real.faersReports = fda.adverse.totalReports;
      } catch {}
      try {
        const disease = String(candidate.data?.disease ?? "").trim();
        if (disease) {
          const trials = await fetchClinicalTrials([name, disease], { signal: options.signal, limit: 1 });
          if (trials?.totalCount !== undefined) real.trials = trials.totalCount;
        }
      } catch {}
    }
  } else if (candidate.domain === "chemistry") {
    // Measure the proposed structure for real. An invented molecule is parsed
    // and characterised by RDKit exactly as an established one is, so novelty
    // costs it nothing and buys it nothing: only the numbers count.
    const smiles = String(candidate.data?.smiles ?? "").trim();
    if (smiles) {
      try {
        const cheminfo = await runCheminfo(smiles, { pythonPath: options.pythonPath, signal: options.signal });
        real.qed = cheminfo.qedDrugLikeness;
        real.logP = cheminfo.logP;
        real.molecularWeight = (cheminfo as Record<string, unknown>).molecularWeight;
        real.lipinskiBreaks = cheminfo.lipinskiBreaks?.length ?? 0;
        real.smilesParsed = true;
      } catch (error) {
        // An unparseable structure is a real result: it means the proposal was
        // not a chemically valid molecule, and it should score accordingly.
        real.smilesParsed = false;
        failures.push(`cheminfo: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const material = String(candidate.data?.material ?? "").trim();
    if (material) {
      try {
        const found = await runMaterialLookup({ name: material }, { pythonPath: options.pythonPath, signal: options.signal });
        const props = found as Record<string, unknown>;
        if (props) {
          real.materialName = props.key ?? material;
          real.materialDensity = props.density_kg_per_m3 ?? props.density;
          real.materialFound = true;
        }
      } catch (error) {
        real.materialFound = false;
        failures.push(`material: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const name = String(candidate.data?.name ?? "").trim();
    // As above: no records by name for a structure that does not exist yet.
    if (name && !candidate.novel) {
      try {
        const chembl = await fetchChemblBioactivity(name, { signal: options.signal });
        if (chembl) real.chemblActivities = chembl.activityCount;
      } catch {}
    }
  } else if (candidate.domain === "physics") {
    try {
      const check = await runPhysicsCheck({
        formula: String(candidate.data.formula ?? ""),
        substitutions: (candidate.data.substitutions ?? {}) as Record<string, string>,
        target: candidate.data.target,
        tolerancePct: 5,
      }, { pythonPath: options.pythonPath, signal: options.signal });
      real.dimensionsMatch = check.dimensionsMatch;
      real.ratioActualOverTarget = check.ratioActualOverTarget;
      real.siValue = check.siValue;
      real.withinTolerance = check.withinTolerance;
    } catch (error) {
      failures.push(`physics_check: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
    }
  } else if (candidate.domain === "circuit") {
    const analysis = candidate.data?.analysis;
    const analysisType = analysis?.type ?? "op";
    // AC and transient run on Forge's own NumPy solver, which is always present.
    // ngspice is only reached for netlists using semiconductor device models the
    // linear solver cannot represent.
    if (analysisType === "tran" || analysisType === "ac") {
      const measureNodes = candidate.data?.measure_nodes ?? [String(candidate.data?.vout_node ?? "out")];
      const voutNode = String(candidate.data?.vout_node ?? "out").toLowerCase();
      try {
        const out = await runCircuitDynamic(
          { netlist: candidate.data.netlist ?? [], analysis, measure_nodes: measureNodes },
          { pythonPath: options.pythonPath, signal: options.signal }
        );
        real.circuitBackend = out.backend;
        real.circuitAnalysis = analysisType;
        real.circuitSummary = out.summary;
        const nodeSummary = out.summary?.[voutNode];
        if (nodeSummary) {
          if (analysisType === "ac") {
            if (nodeSummary.minus_3dB?.frequency_Hz !== undefined) real.cornerFrequencyHz = nodeSummary.minus_3dB.frequency_Hz;
            if (nodeSummary.shape) real.filterShape = nodeSummary.shape;
            if (nodeSummary.max_dB !== undefined) real.peakGainDb = nodeSummary.max_dB;
          } else {
            if (nodeSummary.final !== undefined) real.vout = nodeSummary.final;
            if (nodeSummary.max !== undefined) real.voutMax = nodeSummary.max;
            if (nodeSummary.peak_to_peak !== undefined) real.rippleVolts = nodeSummary.peak_to_peak;
            if (nodeSummary.settling_time_s !== undefined) real.settlingTimeS = nodeSummary.settling_time_s;
          }
        }
        if (candidate.data?.target_voltage !== undefined) real.targetVoltage = Number(candidate.data.target_voltage);
      } catch (error) {
        failures.push(`circuit_${analysisType}: ${error instanceof Error ? error.message.slice(0, 100) : "failed"}`);
      }
    } else {
      try {
        const circuit = await runCircuit(candidate.data.netlist ?? [], { pythonPath: options.pythonPath, signal: options.signal });
        real.nodeVoltages = circuit.nodeVoltages;
        real.totalPowerW = circuit.totalResistorPowerW;
        real.circuitBackend = "mna-dc";
        const voutNode = String(candidate.data.vout_node ?? "vout");
        if (circuit.nodeVoltages[voutNode] !== undefined) real.vout = circuit.nodeVoltages[voutNode];
        if (candidate.data.target_voltage !== undefined) real.targetVoltage = Number(candidate.data.target_voltage);
      } catch (error) {
        failures.push(`circuit: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
  } else if (candidate.domain === "business") {
    // Per-candidate SEC EDGAR lookup: when the AI gave a competitors_search_term,
    // hit EDGAR for how many public filings mention it and which companies.
    // This makes "is this market real?" an evidence question per variant.
    const edgarTerm = String(candidate.data?.competitors_search_term ?? "").trim();
    if (edgarTerm) {
      try {
        const sec = await fetchSecEdgar(edgarTerm, { signal: options.signal, limit: 4 });
        if (sec?.hits?.length) {
          real.secFilings = sec.totalMatches;
          real.secTopCompanies = sec.hits.slice(0, 3).map((hit) => hit.companyName.split("  ")[0]);
        }
      } catch (error) {
        failures.push(`sec_edgar: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const market = candidate.data?.market;
    if (market?.population) {
      try {
        const out = await runMarketSize({
          population: market.population,
          addressableShare: market.addressable_share ?? { low: 0.01, likely: 0.05, high: 0.2 },
          spendPerUserPerYear: market.spend_per_user_per_year ?? { low: 10, likely: 50, high: 200 },
          samShare: market.sam_share ?? { low: 0.1, likely: 0.2, high: 0.4 },
          somShare: market.som_share ?? { low: 0.005, likely: 0.02, high: 0.05 },
          currency: String(market.currency ?? "GBP"),
        }, { pythonPath: options.pythonPath, signal: options.signal });
        real.somMedian = (out.som as any)?.median;
        real.tamMedian = (out.tam as any)?.median;
        real.currency = out.currency;
      } catch (error) {
        failures.push(`market_size: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const econ = candidate.data?.unit_economics;
    if (econ?.arpu_per_month) {
      try {
        const out = await runUnitEconomics({
          arpuPerMonth: Number(econ.arpu_per_month),
          grossMarginPct: Number(econ.gross_margin_pct ?? 70),
          churnPerMonth: Number(econ.churn_per_month ?? 0.03),
          cac: Number(econ.cac ?? 100),
        }, { pythonPath: options.pythonPath, signal: options.signal });
        real.ltvToCac = out.ltv_to_cac;
        real.paybackMonths = out.payback_months;
        real.verdict = out.verdict;
      } catch (error) {
        failures.push(`unit_economics: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
  } else if (candidate.domain === "math") {
    const solve = candidate.data?.solve;
    if (solve?.equation) {
      try {
        const out = await runMathSolve({ equation: String(solve.equation), unknown: String(solve.unknown ?? "x") }, { pythonPath: options.pythonPath, signal: options.signal });
        const solutions = (out.solutions as any[]) ?? [];
        real.solved = solutions.length > 0;
        real.solutions = solutions.map((item) => item.numeric ?? item.exact);
      } catch (error) {
        failures.push(`math_solve: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    // A claim the idea rests on — "efficiency scales with the square of the
    // radius", "the error stays under one percent" — is testable rather than
    // merely assertable, so it gets tested. A counterexample here is worth
    // more than any amount of prose about plausibility: it is the end of the
    // claim, with the numbers that end it.
    const claim = candidate.data?.conjecture ?? candidate.data?.claim;
    if (typeof claim === "string" && claim.trim()) {
      try {
        const out = await runMathConjecture({
          claim: String(claim),
          variables: (candidate.data?.conjecture_ranges ?? undefined) as Record<string, [number, number]> | undefined,
          integerOnly: Boolean(candidate.data?.integer_only),
        }, { pythonPath: options.pythonPath, signal: options.signal });
        real.claim = out.claim;
        real.claimVerdict = out.verdict;
        real.claimConclusion = out.conclusion;
        if (out.counterexample) real.claimCounterexample = out.counterexample;
        if (out.proofMethod) real.claimProofMethod = out.proofMethod;
        if (out.undefinedAt?.length) real.claimUndefinedAt = out.undefinedAt;
        if (typeof out.pointsTested === "number") real.claimPointsTested = out.pointsTested;
      } catch (error) {
        failures.push(`math_conjecture: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    // Measurements the idea rests on can be handed over as data, and the shape
    // behind them searched for. The verdict matters more than the expression:
    // "no relation found" and "underdetermined" are the useful answers when
    // they are the true ones.
    const observed = candidate.data?.observations;
    if (observed && Array.isArray(observed.x) && Array.isArray(observed.y)) {
      try {
        const out = await runMathDiscover({
          x: observed.x.map(Number).filter((value: number) => Number.isFinite(value)),
          y: observed.y.map(Number).filter((value: number) => Number.isFinite(value)),
        }, { pythonPath: options.pythonPath, signal: options.signal });
        real.relationVerdict = out.verdict;
        real.relationConclusion = out.conclusion;
        if (out.verdict === "exact_fit" || out.verdict === "approximate_fit") {
          real.relation = out.best.expression;
          real.relationRms = out.best.rmsError;
          real.relationRSquared = out.best.rSquared;
        }
      } catch (error) {
        failures.push(`math_discover: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const n = candidate.data?.sample_size_per_arm;
    if (Number.isFinite(Number(n))) real.sampleSizePerArm = Number(n);
  } else if (candidate.domain === "engineering") {
    // Resolve the named material to real engineering properties before running
    // the beam / column / heat labs. If the AI gave us "S275 steel" or "CFRP",
    // we substitute curated density, E, yield strength, k. The explicit *_Pa /
    // *_W_per_mK overrides win over the resolved material; this is strictly
    // additive so hardcoded values keep working.
    const materialName = String(candidate.data?.material ?? "").trim();
    let material: Awaited<ReturnType<typeof runMaterialLookup>> | null = null;
    if (materialName) {
      try {
        material = await runMaterialLookup({ name: materialName }, { pythonPath: options.pythonPath, signal: options.signal });
        if (material.key) {
          real.material = { key: material.key, name: materialName, provenance: material.provenance };
          if (material.densityKgPerM3) real.materialDensity = material.densityKgPerM3;
        } else {
          // A lookup that fails reports it by throwing, so that lands in the
          // catch below. Reaching here means a reply with no key and no error,
          // which should not happen but is worth recording rather than
          // treating as a successful lookup.
          failures.push(`material: no match for "${materialName}"`);
        }
      } catch (error) {
        failures.push(`material: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const beam = candidate.data?.beam;
    if (beam?.length_m) {
      try {
        const out = await runBeamBending({
          length_m: Number(beam.length_m), width_m: Number(beam.width_m), height_m: Number(beam.height_m),
          load_N_per_m: Number(beam.load_N_per_m),
          youngsModulusPa: Number(beam.youngsModulusPa ?? material?.youngsModulusPa ?? 200e9),
          yieldStrengthPa: Number(beam.yieldStrengthPa ?? material?.yieldStrengthPa ?? 250e6),
        }, { pythonPath: options.pythonPath, signal: options.signal });
        real.safetyFactor = out.safety_factor;
        real.deflectionMm = out.max_deflection_mm;
        real.stressMPa = out.max_bending_stress_MPa;
      } catch (error) {
        failures.push(`beam: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const col = candidate.data?.column;
    if (col?.length_m) {
      try {
        const out = await runColumnBuckling({
          length_m: Number(col.length_m), width_m: Number(col.width_m), height_m: Number(col.height_m),
          youngsModulusPa: Number(col.youngsModulusPa ?? material?.youngsModulusPa ?? 200e9),
          end_conditions: String(col.end_conditions ?? "pin-pin"),
        }, { pythonPath: options.pythonPath, signal: options.signal });
        real.eulerCriticalLoadKN = out.euler_critical_load_kN;
      } catch (error) {
        failures.push(`column: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
    const heat = candidate.data?.heat;
    const heatK = heat?.thermalConductivityWPerMK ?? material?.thermalConductivityWPerMK;
    if (heat && heatK) {
      try {
        const out = await runHeatConduction({
          thermalConductivityWPerMK: Number(heatK),
          area_m2: Number(heat.area_m2), thickness_m: Number(heat.thickness_m), delta_T_K: Number(heat.delta_T_K),
        }, { pythonPath: options.pythonPath, signal: options.signal });
        real.heatFlowW = out.heat_flow_W;
      } catch (error) {
        failures.push(`heat: ${error instanceof Error ? error.message.slice(0, 80) : "failed"}`);
      }
    }
  }
  return { real, failures };
};

/**
 * Score a chemistry candidate on what RDKit and the materials table measured.
 *
 * Without this every chemistry and biology candidate fell through to a flat
 * 50, so a round of twelve proposals came back twelve-way tied and the second
 * round had no idea which to refine. Exploration that cannot tell its
 * candidates apart is not exploration: there is no hill to climb.
 */
const scoreChemistry = (realNumbers: Record<string, unknown>, outcomes: string[]): number => {
  let score = 40;
  // A structure that will not parse is not a molecule, whoever proposed it.
  if (realNumbers.smilesParsed === false) {
    outcomes.push("structure could not be parsed as a molecule");
    return clampScore(15);
  }
  if (realNumbers.smilesParsed === true) {
    score += 10;
    outcomes.push("structure parses as a valid molecule");
  }
  const qed = Number(realNumbers.qed);
  if (Number.isFinite(qed)) {
    score += qed >= 0.67 ? 20 : qed >= 0.4 ? 10 : 0;
    outcomes.push(`QED ${qed}`);
  }
  const breaks = Number(realNumbers.lipinskiBreaks ?? 0);
  if (Number.isFinite(breaks) && breaks > 1) {
    score -= 10;
    outcomes.push(`${breaks} Lipinski violations`);
  }
  if (realNumbers.materialFound === true) {
    score += 10;
    outcomes.push(`material ${String(realNumbers.materialName)} found with real properties`);
  } else if (realNumbers.materialFound === false) {
    score -= 5;
    outcomes.push("named material is not in the reference table");
  }
  const chembl = Number(realNumbers.chemblActivities);
  if (Number.isFinite(chembl) && chembl > 0) {
    score += 10;
    outcomes.push(`${chembl} measured bioactivities in ChEMBL`);
  }
  return clampScore(score);
};

const scoreForDomain = (domain: LabResults["domain"], real: Record<string, unknown>, outcomes: string[]): number => {
  switch (domain) {
    case "drug": return scoreDrug(real, outcomes);
    // Biology candidates carry a molecule and a protein, so they are judged on
    // the same docking and drug-likeness numbers rather than tied at a default.
    case "biology": return scoreDrug(real, outcomes);
    case "chemistry": return scoreChemistry(real, outcomes);
    case "physics": return scorePhysics(real, outcomes);
    case "circuit": return scoreCircuit(real, outcomes);
    case "business": return scoreBusiness(real, outcomes);
    case "math": return scoreMath(real, outcomes);
    case "engineering": return scoreEngineering(real, outcomes);
    default: return 50;
  }
};

/**
 * Rank by score, and break a tie on how completely each was tested.
 *
 * Ties are common and were previously settled by whichever order the model
 * happened to return: a round of twelve chemistry proposals once came back
 * twelve-way tied. Where two candidates scored the same, the one that stood up
 * to more checks is the better answer to give a reader, and it is the one the
 * next round should refine.
 */
const byScoreThenCoverage = (a: ExplorerCandidate, b: ExplorerCandidate): number =>
  b.score - a.score || b.tested.completeness - a.tested.completeness || b.tested.measured.length - a.tested.measured.length;

const dedupeByTitle = (candidates: ExplorerCandidate[]): ExplorerCandidate[] => {
  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const key = candidate.title.toLowerCase().trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// --------------- main entry

export type ExplorerInputs = {
  parsedIdea: ParsedIdeaInput;
  client: LLMClient | null;
  domain: LabResults["domain"];
  signal?: AbortSignal;
  pythonPath?: string;
  rounds?: number;
  candidatesPerRound?: number;
  keepTopPerRound?: number;
  /** Consent to send protein sequences to the public alignment server. */
  allowMsaServer?: boolean;
  /** How many top candidates get the expensive Boltz-2 re-score. */
  verifyTopN?: number;
  logger?: (message: string) => void;
  /**
   * The tools to measure candidates with. Defaults to the real ones; a test
   * passes fakes so the engine can be driven with no Python and no network.
   */
  labs?: ExplorerLabs;
  /**
   * The other disciplines the router judged the idea to span, at most two and
   * never including the primary. Each is explored with the same engine and
   * reported on its own, because a real invention is rarely decided by one
   * field alone: a thruster that works physically still has to be built and
   * paid for.
   */
  secondaryDomains?: NonNullable<LabResults["domain"]>[];
  /** Rounds to spend on each secondary domain. One by default, three at most. */
  secondaryRounds?: number;
  /**
   * How many combined candidates to ask for once the rounds are done, built
   * from the two highest-ranked. None by default: it costs a further model
   * call and a further set of lab runs, so the caller decides. Four at most.
   */
  crossoverCount?: number;
};

export const runAutonomousExplorer = async (inputs: ExplorerInputs): Promise<ExplorerReport> => {
  // Depth budget. Default 2 rounds × 6 candidates (12 total, ~10 min on a laptop).
  // Max 5 rounds × 25 candidates (125 total, ~90 min) — scale the user chose in
  // Settings. Deep mode lets Forge rival a Jarvis-style exploration pass.
  const rounds = Math.max(1, Math.min(inputs.rounds ?? 2, 5));
  const candidatesPerRound = Math.max(2, Math.min(inputs.candidatesPerRound ?? 6, 25));
  const keepTopPerRound = Math.max(1, Math.min(inputs.keepTopPerRound ?? 2, 8));
  const log = inputs.logger ?? (() => {});

  if (!inputs.client) return { message: "Autonomous exploration needs an AI connection.", rounds: 0, attempted: 0, candidates: [] };
  const labs = inputs.labs ?? realLabs;
  const probe = await labs.probeLabs({ pythonPath: inputs.pythonPath, signal: inputs.signal });
  const targets = labs.listTargets();

  const receptorList = targets.map((target) => `- ${target.key}: ${target.label} — ${target.diseaseHints.join(", ")}`).join("\n");
  const domainSchemas: Record<string, string> = {
    drug: `{"title":"short label","rationale":"one-line why","smiles":"SMILES string","name":"compound name","novel":true if this structure is one you are inventing rather than an established compound, false if it is a known substance,"receptor_key":"one of [${targets.map((t) => t.key).join(", ")}] OR null","alphafold_target":"UniProt accession (eg P37231) or protein/gene name (eg PPARG, SCN1A) — use this when receptor_key is null to dock against an AlphaFold-predicted structure","disease":"short condition term"}`,
    // Biology candidates are tested the same way as drugs: a molecule docked
    // against a named protein. Without this entry the explorer returned no
    // candidates at all for anything routed to biology, which is the worst
    // possible answer to "invent me a mechanism".
    biology: `{"title":"short label","rationale":"one-line why","smiles":"SMILES string for the molecule or probe that acts on this pathway","name":"compound or modality name","novel":true if you are inventing this structure, false if it is established,"receptor_key":"one of [${targets.map((t) => t.key).join(", ")}] OR null","alphafold_target":"UniProt accession or gene name for the protein this acts on (eg AR, SRD5A2, IL4R) — used to dock against an AlphaFold-predicted structure","disease":"short condition term"}`,
    // Chemistry candidates are measured by RDKit on the proposed structure and
    // by a real materials table, so an invented molecule earns its score the
    // same way a known one does.
    chemistry: `{"title":"short label","rationale":"one-line why","smiles":"SMILES string for the key molecule","name":"compound name","novel":true if you are inventing this structure, false if it is established,"material":"optional real engineering material name (eg PTFE, 6061 aluminium, graphite) that Forge looks up for real density, modulus and conductivity"}`,
    physics: `{"title":"short label","rationale":"...","formula":"expression with unit symbols","substitutions":{"var":"value*unit"},"target":"value*unit"}`,
    circuit: `{"title":"short label","rationale":"...","netlist":[{"kind":"V|R|I|C|L|OA","name":"...","nodes":["n1","n2"],"value":number,"ac":1.0,"wave":{"type":"sine|pulse|step|pwl|dc","amplitude":n,"freq":n,"low":n,"high":n,"width":n,"period":n}}],"vout_node":"name of output node","target_voltage":number,"analysis":{"type":"op|tran|ac","step_s":1e-5,"stop_s":1e-3,"method":"backward_euler|trapezoidal","use_initial_conditions":true,"sweep":"dec","points_per_decade":20,"f_start":1,"f_stop":1e6},"measure_nodes":["out","n2"]} — all three analyses are always available (DC operating point, transient, and AC frequency sweep) on Forge's own solver. Use "ac" with a source carrying "ac":1.0 to get the -3 dB corner and roll-off of a filter; use "tran" with a "wave" on the source for step/switching behaviour, ripple and settling time. Op-amps (OA) take nodes [+in, -in, out].`,
    business: `{"title":"short label","rationale":"...","competitors_search_term":"short phrase for SEC EDGAR competitor lookup (eg 'carbon accounting SaaS', 'telemedicine platform') — Forge hits EDGAR per candidate","market":{"population":{"low":...,"likely":...,"high":...},"addressable_share":{"low":...,"likely":...,"high":...},"spend_per_user_per_year":{"low":...,"likely":...,"high":...},"sam_share":{...},"som_share":{...},"currency":"GBP|USD"},"unit_economics":{"arpu_per_month":n,"gross_margin_pct":0-100,"churn_per_month":0-1,"cac":n}}`,
    math: `{"title":"short label","rationale":"...","solve":{"equation":"expr=0","unknown":"x"},"conjecture":"optional claim to put to the test, as lhs=rhs or lhs<=rhs — a relation the idea depends on being true","conjecture_ranges":{"x":[low,high]},"integer_only":optional boolean,"observations":{"x":[numbers],"y":[numbers]},"sample_size_per_arm":optional integer}`,
    engineering: `{"title":"short label","rationale":"...","material":"material name (eg S275 steel, Al 6061-T6, CFRP, Ti-6Al-4V, concrete C30, PLA, carbon fibre, bamboo) — Forge looks up real E, yield strength, density, k from its curated table","beam":{"length_m":n,"width_m":n,"height_m":n,"load_N_per_m":n},"column":{"length_m":n,"width_m":n,"height_m":n,"end_conditions":"pin-pin"},"heat":{"area_m2":n,"thickness_m":n,"delta_T_K":n}}`,
  };
  const schema = inputs.domain ? domainSchemas[inputs.domain] ?? null : null;
  if (!schema) {
    return { message: `Autonomous exploration does not yet have a domain schema for '${inputs.domain}'.`, rounds: 0, attempted: 0, candidates: [] };
  }

  /**
   * One domain's exploration, start to finish: ask, measure, score, keep the
   * best, ask again for refinements of those.
   *
   * Extracted so a secondary domain gets the identical engine rather than a
   * second copy of it. The fan-out in labs/agent.ts took the other road and
   * re-implemented three of its domain blocks; those copies have already
   * drifted, down to the primary path recording a lab failure and the
   * secondary path swallowing it.
   */
  const exploreDomain = async (args: {
    domain: LabResults["domain"];
    schema: string;
    rounds: number;
    idPrefix: string;
    /** Appended to each log line, so a secondary pass is distinguishable. */
    logSuffix: string;
  }): Promise<{ candidates: ExplorerCandidate[]; attempted: number; roundsRun: number }> => {
    const allCandidates: ExplorerCandidate[] = [];
    let seeds: ExplorerCandidate[] = [];

    for (let round = 0; round < args.rounds; round += 1) {
      log(`Round ${round + 1}${args.logSuffix}: asking AI for ${candidatesPerRound} diverse candidates.`);
      const basePrompt = round === 0
        ? `Idea: "${inputs.parsedIdea.title}"\n${inputs.parsedIdea.summary.slice(0, 500)}\n\nPropose ${candidatesPerRound} genuinely different candidate approaches for this ${args.domain} idea. Make them diverse in mechanism, scale, geography, or technology — not minor variations. For each, return the schema below filled in with CONCRETE values (real receptors from the allowlist, real numbers, real formulas), not placeholders.

This is an invention tool, so the person may have described only an outcome — "a product to help my hair grow thicker", "find a cure for asthma" — and left the mechanism to you. That mechanism is what you are being asked to invent. Name a specific pathway, target and molecule for each candidate; never answer that the idea is too vague, and never propose "do more research" as a candidate.

You may propose molecules that do not exist yet, and you should when an existing one cannot do the job. A structure you invent is tested exactly as a known one is: the SMILES goes through RDKit for drug-likeness and through docking for binding affinity, so a novel candidate earns its score from the same measurements. Two rules make that possible. Give chemically valid SMILES that a cheminformatics toolkit will parse, because an unparseable string scores nothing. And set "novel" to true for any structure that is not an established compound, so the report can mark it as a computational prediction rather than a known substance. Mixing known compounds with invented ones in the same round is good: it shows whether inventing something new actually beats what already exists.`
        : `Idea: "${inputs.parsedIdea.title}"\n${inputs.parsedIdea.summary.slice(0, 400)}\n\nThese top-scoring approaches already ran:\n${seeds.map((seed) => `- ${seed.title}: scored ${seed.score}/100, outcomes: ${seed.outcomes.slice(0, 3).join("; ")}`).join("\n")}\n\nGenerate ${candidatesPerRound} REFINED variants of the top ones, keeping what worked and changing one thing per variant (different compound, different receptor, different numbers, different delivery route, etc.).`;
      const prompt = `${basePrompt}\n\nReceptor allowlist (for the drug domain):\n${receptorList || "(none)"}\n\nSchema per candidate:\n${args.schema}\n\nReturn ONLY JSON: {"candidates": [ ...candidatesPerRound entries conforming to the schema... ]}`;

      let proposals: any[] = [];
      try {
        const reply = await inputs.client!.chat(
          [
            { role: "system", content: "You propose diverse, concrete candidate approaches as JSON. Never use placeholders; always fill in real values." },
            { role: "user", content: prompt },
          ],
          { signal: inputs.signal, maxTokens: 9000 }
        );
        const parsed = parseJsonLoose<{ candidates?: any[] }>(String(reply));
        proposals = Array.isArray(parsed.candidates) ? parsed.candidates.slice(0, candidatesPerRound) : [];
      } catch (error) {
        log(`Round ${round + 1}${args.logSuffix} proposal failed: ${error instanceof Error ? error.message.slice(0, 100) : "unknown"}`);
        break;
      }
      if (proposals.length === 0) {
        log(`Round ${round + 1}${args.logSuffix} produced no proposals.`);
        break;
      }

      const roundCandidates: ExplorerCandidate[] = [];
      for (let i = 0; i < proposals.length; i += 1) {
        const proposal = proposals[i];
        const outcomes: string[] = [];
        let real: Record<string, unknown> = {};
        let failures: string[] = [];
        try {
          const run = await runLabsForCandidate({ data: proposal, domain: args.domain, targets, novel: isInvented(proposal) }, { pythonPath: inputs.pythonPath, signal: inputs.signal, probe: { canNgspice: probe.canNgspice }, labs });
          real = run.real;
          failures = run.failures;
        } catch (error) {
          failures = [`error: ${error instanceof Error ? error.message.slice(0, 80) : "unknown"}`];
        }
        const score = scoreForDomain(args.domain, real, outcomes);
        // Counted after the labs have run and before the candidate is built,
        // so the record carries both halves of the answer: how good the
        // numbers were, and how many of them there are.
        const tested = measureCoverage({ domain: args.domain, realNumbers: real, novel: isInvented(proposal) });
        const parentId = seeds.find((seed) => proposal.parent_title === seed.title)?.id;
        const candidate: ExplorerCandidate = {
          id: `${args.idPrefix}${idOf(round, i)}`,
          round: round + 1,
          parentId,
          origin: round === 0 ? "proposed" : "refined",
          title: trimToWord(String(proposal.title ?? `Candidate ${i + 1}`), 120),
          rationale: trimToWord(String(proposal.rationale ?? ""), 240),
          novel: isInvented(proposal),
          smiles: String(proposal.smiles ?? "").trim() || undefined,
          domain: args.domain,
          score,
          outcomes,
          realNumbers: real,
          failures: failures.length ? failures : undefined,
          tested,
        };
        roundCandidates.push(candidate);
        allCandidates.push(candidate);
        log(`Round ${round + 1}${args.logSuffix} candidate ${i + 1}/${proposals.length}: "${candidate.title.slice(0, 60)}" → ${score}/100 ${outcomes[0] ? `(${outcomes[0]})` : ""}`);
        if (inputs.signal?.aborted) break;
      }

      const sorted = dedupeByTitle([...roundCandidates]).sort(byScoreThenCoverage);
      seeds = sorted.slice(0, keepTopPerRound);
      if (inputs.signal?.aborted) break;
      if (!probe.canCheminfo && !probe.canDock && !probe.canCircuit && !probe.canPhysics) break;
    }

    return {
      candidates: dedupeByTitle([...allCandidates]).sort(byScoreThenCoverage),
      attempted: allCandidates.length,
      roundsRun: seeds.length ? seeds[0].round : 0,
    };
  };

  const primary = await exploreDomain({ domain: inputs.domain, schema, rounds, idPrefix: "", logSuffix: "" });

  /**
   * Combine the two leading candidates into something neither of them is.
   *
   * Refinement changes one thing about one candidate, so a round of it
   * explores a neighbourhood. It cannot reach an approach whose good
   * properties are split across two different candidates — the compound with
   * the better binding and the one with the better drug-likeness, the layout
   * with the margin and the one with the reach. Those stay apart however many
   * rounds run, because every round starts again from a single parent.
   *
   * So the parents are given to the model together, with what each was
   * measured at, and it is asked for an approach that takes a named feature
   * from each. The result is then measured by the same tools as everything
   * else: a crossover earns its score, it is not credited with its parents'.
   *
   * Every crossover is marked novel whatever the model says about it. Two
   * established compounds do not combine into a third established compound,
   * and two shipped business models do not combine into a shipped one. The
   * thing has not been made, so the report presents it as a computational
   * prediction and no record is looked up under any name it was given.
   */
  const crossoverCount = Math.max(0, Math.min(Math.trunc(inputs.crossoverCount ?? 0), 4));
  const crossed: ExplorerCandidate[] = [];
  if (crossoverCount > 0 && primary.candidates.length >= 2 && !inputs.signal?.aborted) {
    const [first, second] = primary.candidates;
    log(`Crossover: combining "${first.title.slice(0, 40)}" and "${second.title.slice(0, 40)}".`);
    const describeParent = (parent: ExplorerCandidate, label: string) =>
      [
        `${label}: "${parent.title}" scored ${parent.score}/100.`,
        `  Why it was proposed: ${parent.rationale || "not stated"}.`,
        `  What was measured: ${parent.outcomes.join("; ") || "nothing"}.`,
        parent.smiles ? `  Structure: ${parent.smiles}` : "",
        parent.tested.missing.length ? `  Not tested on: ${parent.tested.missing.join("; ")}.` : "",
      ]
        .filter(Boolean)
        .join("\n");
    const prompt = `Idea: "${inputs.parsedIdea.title}"\n${inputs.parsedIdea.summary.slice(0, 400)}\n\nTwo approaches scored highest when tested with real tools:\n\n${describeParent(first, "A")}\n\n${describeParent(second, "B")}\n\nPropose ${crossoverCount} approach${crossoverCount === 1 ? "" : "es"} that combine${crossoverCount === 1 ? "s" : ""} them: take a specific, named feature from A and a specific, named feature from B, and make something that is neither. Do not average them and do not restate one of them with a new title. For a molecule this means a structure that carries a fragment or substitution from each parent, as valid SMILES a cheminformatics toolkit will parse; for anything else it means a mechanism, layout or model that uses a concrete element of each.\n\nFor each, also return "from_a" and "from_b": one short phrase each, naming exactly what you took from that parent.\n\nReceptor allowlist (for the drug domain):\n${receptorList || "(none)"}\n\nSchema per candidate (plus from_a and from_b):\n${schema}\n\nReturn ONLY JSON: {"candidates": [ ... ]}`;

    let proposals: any[] = [];
    try {
      const reply = await inputs.client.chat(
        [
          { role: "system", content: "You combine two tested approaches into a new one as JSON. Never use placeholders; always fill in real values." },
          { role: "user", content: prompt },
        ],
        { signal: inputs.signal, maxTokens: 9000 }
      );
      const parsed = parseJsonLoose<{ candidates?: any[] }>(String(reply));
      proposals = Array.isArray(parsed.candidates) ? parsed.candidates.slice(0, crossoverCount) : [];
    } catch (error) {
      log(`Crossover proposal failed: ${error instanceof Error ? error.message.slice(0, 100) : "unknown"}`);
    }

    for (let i = 0; i < proposals.length; i += 1) {
      if (inputs.signal?.aborted) break;
      const proposal = proposals[i];
      const outcomes: string[] = [];
      let real: Record<string, unknown> = {};
      let failures: string[] = [];
      try {
        // Measured as a novel structure, so no database lookup can hand it a
        // parent's bioactivities or adverse-event reports.
        const run = await runLabsForCandidate(
          { data: proposal, domain: inputs.domain, targets, novel: true },
          { pythonPath: inputs.pythonPath, signal: inputs.signal, probe: { canNgspice: probe.canNgspice }, labs }
        );
        real = run.real;
        failures = run.failures;
      } catch (error) {
        failures = [`error: ${error instanceof Error ? error.message.slice(0, 80) : "unknown"}`];
      }
      const score = scoreForDomain(inputs.domain, real, outcomes);
      const candidate: ExplorerCandidate = {
        id: `x${i + 1}`,
        // Not a round of its own: it happens once, after the rounds, so it
        // carries the last round's number and says what it is through `origin`.
        round: primary.roundsRun,
        origin: "crossover",
        parentIds: [first.id, second.id],
        inherited: [
          trimToWord(String(proposal.from_a ?? "unstated"), 120),
          trimToWord(String(proposal.from_b ?? "unstated"), 120),
        ],
        title: trimToWord(String(proposal.title ?? `Combination ${i + 1}`), 120),
        rationale: trimToWord(String(proposal.rationale ?? ""), 240),
        novel: true,
        smiles: String(proposal.smiles ?? "").trim() || undefined,
        domain: inputs.domain,
        score,
        outcomes,
        realNumbers: real,
        failures: failures.length ? failures : undefined,
        tested: measureCoverage({ domain: inputs.domain, realNumbers: real, novel: true }),
      };
      crossed.push(candidate);
      log(`Crossover candidate ${i + 1}/${proposals.length}: "${candidate.title.slice(0, 60)}" → ${score}/100 ${outcomes[0] ? `(${outcomes[0]})` : ""}`);
    }
  }

  // Merged into the primary ranking, unlike the secondary domains: a crossover
  // is in the same domain as its parents and scored by the same rubric, so the
  // comparison this makes is one the numbers support.
  const sortedAll = crossed.length
    ? dedupeByTitle([...primary.candidates, ...crossed]).sort(byScoreThenCoverage)
    : primary.candidates;
  const top = sortedAll[0];

  // Deep-learning verification of the winners only.
  //
  // Vina scores a candidate in seconds, Boltz-2 takes minutes, so running the
  // neural model on every candidate would be unaffordable. This mirrors how
  // screening actually works: a cheap scoring function ranks the library, then
  // an expensive, more accurate method re-scores the shortlist. Two independent
  // oracles agreeing is far stronger evidence than either alone.
  const verified = await verifyTopWithBoltz2(sortedAll, { ...inputs, probe, labs }, log);

  /**
   * The secondary domains the router picked, explored with the same engine.
   *
   * Kept to a single round each and reported separately from the primary. The
   * separation is not tidiness: a safety factor and an LTV/CAC ratio are
   * scored by different rubrics with different bases, so putting a 78 from
   * engineering next to a 78 from business in one ranked list would state a
   * comparison that the numbers do not support.
   */
  const secondary: NonNullable<ExplorerReport["secondary"]> = [];
  const secondaryRounds = Math.max(1, Math.min(inputs.secondaryRounds ?? 1, 3));
  const requested = (inputs.secondaryDomains ?? []).filter(
    (domain, index, all) => domain && domain !== inputs.domain && all.indexOf(domain) === index
  );
  for (const domain of requested.slice(0, 2)) {
    if (inputs.signal?.aborted) break;
    const secondarySchema = domain ? domainSchemas[domain] ?? null : null;
    if (!secondarySchema) {
      log(`Secondary domain '${domain}' has no exploration schema; skipping it.`);
      continue;
    }
    const outcome = await exploreDomain({
      domain,
      schema: secondarySchema,
      rounds: secondaryRounds,
      idPrefix: `${domain}-`,
      logSuffix: ` (${domain})`,
    });
    if (outcome.candidates.length === 0) continue;
    secondary.push({
      domain,
      attempted: outcome.attempted,
      topCandidateId: outcome.candidates[0]?.id,
      candidates: outcome.candidates,
    });
  }

  const secondaryNote = secondary.length
    ? ` It also explored ${secondary
        .map((entry) => `${entry.domain}, where the best of ${entry.attempted} scored ${entry.candidates[0]!.score}/100`)
        .join("; ")}. Those scores come from each domain's own rubric and are not comparable with the figure above.`
    : "";

  const message = top
    ? `Autonomous exploration tried ${primary.attempted + crossed.length} approaches across ${primary.roundsRun} round${primary.roundsRun ? "" : "s"}. Best: "${top.title}" at ${top.score}/100 with real tools.${verified ? ` ${verified}` : ""}${secondaryNote}`
    : `Autonomous exploration did not produce any candidates.${secondaryNote}`;
  return {
    message,
    rounds: primary.roundsRun,
    attempted: primary.attempted + crossed.length,
    candidates: sortedAll,
    topCandidate: top,
    ...(secondary.length ? { secondary } : {}),
  };
};

/**
 * Re-score the top drug candidates with Boltz-2 and attach the result to each.
 * Returns a short sentence for the explorer message, or null when the pass did
 * not run (no GPU runtime, no weights, not a drug idea, or the person has not
 * allowed the alignment server).
 */
const verifyTopWithBoltz2 = async (
  sorted: ExplorerCandidate[],
  inputs: ExplorerInputs & { probe: { canBoltz2?: boolean }; labs: ExplorerLabs },
  log: (message: string) => void
): Promise<string | null> => {
  const { runUniprotSequence, runBoltz2 } = inputs.labs;
  if (inputs.domain !== "drug" || !inputs.probe.canBoltz2) return null;
  // The alignment step sends the protein sequence to a public server, so it
  // only happens with explicit consent. Without it the Vina numbers stand on
  // their own and nothing leaves the machine.
  if (!inputs.allowMsaServer) return null;

  const shortlist = sorted
    .filter((candidate) => candidate.realNumbers?.receptorUniprot && candidate.realNumbers?.smiles)
    .slice(0, Math.max(1, inputs.verifyTopN ?? 2));
  if (!shortlist.length) return null;

  // Collected across the shortlist so the comparison can be relative.
  const scored: Array<{ candidate: ExplorerCandidate; logIc50: number | null; probability: number | null }> = [];
  for (const candidate of shortlist) {
    const uniprot = String(candidate.realNumbers.receptorUniprot);
    const smiles = String(candidate.realNumbers.smiles);
    try {
      const target = await runUniprotSequence({ target: uniprot }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
      if (target.error || !target.sequence) {
        candidate.failures = [...(candidate.failures ?? []), `boltz2: no sequence for ${uniprot}`];
        continue;
      }
      log(`Verifying "${candidate.title}" with Boltz-2 against ${target.label}.`);
      const result = await runBoltz2(
        { sequence: target.sequence, smiles, label: candidate.title, allowMsaServer: true, fast: true },
        { pythonPath: inputs.pythonPath, signal: inputs.signal }
      );
      if (result.error) {
        candidate.failures = [...(candidate.failures ?? []), `boltz2: ${result.error.slice(0, 120)}`];
        continue;
      }
      // Stored under a name that says what it is. Calling it "ic50" invites a
      // reader to treat it as a potency measurement; it is ~400x weaker than
      // measured values on the pair tested here, and useful only for ordering.
      candidate.realNumbers.boltz2RelativeScore = result.log_ic50_um ?? null;
      candidate.realNumbers.boltz2EstimatedIc50Um = result.ic50_um ?? null;
      candidate.realNumbers.boltz2NotCalibrated = true;
      candidate.realNumbers.boltz2KcalPerMol = result.affinity_kcal_per_mol ?? null;
      candidate.realNumbers.boltz2BinderProbability = result.binder_probability ?? null;
      candidate.realNumbers.boltz2LigandIptm = result.ligand_iptm ?? null;

      // Record the raw value for the relative comparison that happens once the
      // whole shortlist has been scored. Deliberately NOT compared against an
      // absolute potency threshold here: upstream states that affinity values
      // are meaningful for comparing active molecules with each other, not as
      // calibrated potency, and a measured 40 nM drug came back at 17 uM in
      // testing. Treating that figure as a potency claim would mislead someone
      // into dropping a good molecule.
      scored.push({ candidate, logIc50: result.log_ic50_um ?? null, probability: result.binder_probability ?? null });

      // The binder probability is recorded but NOT gated on a fixed threshold.
      // Measured on this machine against COX-2: celecoxib 29.7% and rofecoxib
      // 43.0%, both marketed drugs, against glucose at 21.2%. A 0.5 cut-off
      // would therefore flag genuine drugs as non-binders every time. The
      // numbers carry some signal but their absolute scale does not support a
      // verdict, so they are reported for the person to weigh and nothing else.
      scored[scored.length - 1]!.probability = result.binder_probability ?? null;
    } catch (error) {
      candidate.failures = [...(candidate.failures ?? []), `boltz2: ${error instanceof Error ? error.message.slice(0, 100) : "failed"}`];
    }
  }
  const usable = scored.filter((entry) => typeof entry.logIc50 === "number");
  if (!usable.length) return null;

  // Rank by the neural model (lower log10(IC50) is stronger) and ask whether it
  // puts the same molecule on top as the docking score did. That is a question
  // about ordering, which is what this output supports — unlike "is it under
  // 1 uM", which assumes a calibration the model does not claim.
  const byBoltz = [...usable].sort((a, b) => (a.logIc50 as number) - (b.logIc50 as number));
  const byVina = [...usable].sort(
    (a, b) =>
      Number(a.candidate.realNumbers.bestAffinityKcalPerMol ?? 0) - Number(b.candidate.realNumbers.bestAffinityKcalPerMol ?? 0)
  );
  const sameWinner = byBoltz[0]?.candidate.title === byVina[0]?.candidate.title;

  for (const [index, entry] of byBoltz.entries()) {
    entry.candidate.realNumbers.boltz2Rank = index + 1;
    entry.candidate.realNumbers.boltz2OfShortlist = byBoltz.length;
  }
  byBoltz[0]!.candidate.realNumbers.boltz2RankedBest = true;

  if (usable.length === 1) {
    return `Boltz-2 re-scored the top candidate; with only one molecule there is nothing to compare it against.`;
  }
  const caveat =
    " Its affinity values rank molecules against each other but are not calibrated potencies, so they are not shown as predicted concentrations.";
  return sameWinner
    ? `Boltz-2 ranked the same molecule first as the docking score did, across the top ${byBoltz.length} — independent agreement on the ordering.${caveat}`
    : `Boltz-2 ranked "${byBoltz[0]!.candidate.title}" first while docking preferred "${byVina[0]!.candidate.title}", so the ordering of the top ${byBoltz.length} is not settled.${caveat}`;
};
