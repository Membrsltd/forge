// The "Real-world simulations" step: identifies the idea's domain, then runs
// the matching real tools and real databases.
//
// Domains (the AI picks one):
//   drug      — a chemical compound or biologic; runs PubChem, RDKit, ChEMBL,
//               AutoDock Vina against bundled receptors, openFDA, UniProt,
//               ClinicalTrials.gov, Open Targets.
//   circuit   — an electronic device; the AI writes a small SPICE-style netlist
//               and the app solves it (MNA, pure Python), reports voltages,
//               currents and power.
//   physics   — any numerical claim ("12 m/s² thrust", "τ = 10 ms"): the AI
//               writes the formula with units; the app checks it with SymPy
//               and scipy.constants.
//   biology   — a biological target or pathway without a small molecule; runs
//               UniProt and Open Targets.
//   software, general — general research (CrossRef, arXiv) only.

import { describeSourceFailure, type SourceFailure } from "./source-failure.js";
import type { CompoundCheck } from "../compound-check.js";
import { describeBuildRoute } from "./build-route.js";
import type { ParsedIdeaInput } from "../db.js";
import type {
  LabResults,
  LabCompound,
  LabCircuitSim,
  LabPhysicsCheck,
  LabFdaInfo,
  LabProteinInfo,
  LabScholarPaper,
  LabMarketSize,
  LabUnitEconomics,
} from "../db.js";
import { fetchChemblBioactivity, fetchClinicalTrials, fetchDiseaseTargets } from "./biomed.js";
import {
  fetchEuropePmc,
  fetchGithubRepos,
  fetchOpenFda,
  fetchScholarlyPapers,
  fetchSecEdgar,
  fetchUniProtTarget,
  fetchWorldBankIndicator,
} from "./external-data.js";
import {
  listTargets,
  probeLabs,
  runBeamBending,
  runCheminfo,
  runMaterialLookup,
  runCircuit,
  runColumnBuckling,
  runDock,
  runHeatConduction,
  runMarketSize,
  runMathCalc,
  runMathSolve,
  runPhysicsCheck,
  runStatsPower,
  runUnitEconomics,
  type MathCalcOperation,
  type MathSolution,
  type StatsPowerKind,
  type TargetSite,
} from "./lab-runner.js";
import { extractJsonObject as parseJson, type LabChatClient } from "../helpers.js";

type LLMClient = LabChatClient;

/** One object the router model filled in: shape unknown until each field is read. */
type RouterItem = Record<string, unknown>;
type LabRange = { low: number; likely: number; high: number };
/** The router's market inputs; each range is passed to the lab as given. */
type RouterMarketInput = {
  population?: LabRange; addressable_share?: LabRange; spend_per_user_per_year?: LabRange;
  sam_share?: LabRange; som_share?: LabRange; currency?: unknown;
};

/**
 * Every tool and database this stage reaches for outside itself.
 *
 * Same reason as the explorer's ExplorerLabs: until the tools could be
 * substituted, running this stage at all needed an API key, RDKit, Vina and a
 * network, so the part of Forge that decides which laboratory an idea goes to
 * — and therefore which evidence a verdict rests on — had no test that
 * executed it. Each member is the real function's own type, so a substitute of
 * the wrong shape is a compile error.
 */
export type LabTools = {
  listTargets: typeof listTargets;
  probeLabs: typeof probeLabs;
  runCheminfo: typeof runCheminfo;
  runDock: typeof runDock;
  runCircuit: typeof runCircuit;
  runPhysicsCheck: typeof runPhysicsCheck;
  runMaterialLookup: typeof runMaterialLookup;
  runMathSolve: typeof runMathSolve;
  runMathCalc: typeof runMathCalc;
  runStatsPower: typeof runStatsPower;
  runMarketSize: typeof runMarketSize;
  runUnitEconomics: typeof runUnitEconomics;
  runBeamBending: typeof runBeamBending;
  runColumnBuckling: typeof runColumnBuckling;
  runHeatConduction: typeof runHeatConduction;
  fetchChemblBioactivity: typeof fetchChemblBioactivity;
  fetchClinicalTrials: typeof fetchClinicalTrials;
  fetchDiseaseTargets: typeof fetchDiseaseTargets;
  fetchOpenFda: typeof fetchOpenFda;
  fetchSecEdgar: typeof fetchSecEdgar;
  fetchGithubRepos: typeof fetchGithubRepos;
  fetchUniProtTarget: typeof fetchUniProtTarget;
  fetchWorldBankIndicator: typeof fetchWorldBankIndicator;
  fetchEuropePmc: typeof fetchEuropePmc;
  fetchScholarlyPapers: typeof fetchScholarlyPapers;
};

/** The real tools. What a run uses unless a caller says otherwise. */
export const realLabTools: LabTools = {
  listTargets,
  probeLabs,
  runCheminfo,
  runDock,
  runCircuit,
  runPhysicsCheck,
  runMaterialLookup,
  runMathSolve,
  runMathCalc,
  runStatsPower,
  runMarketSize,
  runUnitEconomics,
  runBeamBending,
  runColumnBuckling,
  runHeatConduction,
  fetchChemblBioactivity,
  fetchClinicalTrials,
  fetchDiseaseTargets,
  fetchOpenFda,
  fetchSecEdgar,
  fetchGithubRepos,
  fetchUniProtTarget,
  fetchWorldBankIndicator,
  fetchEuropePmc,
  fetchScholarlyPapers,
};


const matchReceptors = (disease: string, targets: TargetSite[]): TargetSite[] => {
  const lower = ` ${disease.toLowerCase()} `;
  return targets.filter((target) =>
    target.diseaseHints.some((hint) => lower.includes(` ${hint.toLowerCase()} `) || lower.includes(hint.toLowerCase()))
  );
};

export type LabAgentInputs = {
  parsedIdea: ParsedIdeaInput;
  compoundChecks: CompoundCheck[] | null;
  client: LLMClient | null;
  signal?: AbortSignal;
  pythonPath?: string;
  skip?: { disableDocking?: boolean };
  /**
   * The tools and databases to use. Defaults to the real ones; a test passes
   * substitutes so the whole stage runs with no Python and no network.
   */
  tools?: LabTools;
};

export type LabAgentOutcome = {
  message: string;
  skipped?: boolean;
  labResults?: LabResults;
};

/** Every laboratory the router may choose from. */
export const ALLOWED_DOMAINS: NonNullable<LabResults["domain"]>[] = [
  "drug", "circuit", "physics", "biology", "software", "general", "business", "math", "engineering", "chemistry",
];

/**
 * The secondary domains to keep from whatever the router replied with.
 *
 * Pulled out of the parse because it is the one part of routing with edge
 * cases worth stating: a model that invents a domain name, repeats the primary
 * as a secondary, lists the same field twice, returns a string where a list
 * belongs, or offers five when two is the budget. Each of those used to be
 * absorbed silently in the middle of a 70-line try block. Order is the
 * router's, because it ranks them, and the primary is never among them: it
 * already has the whole pipeline.
 */
export const pickSecondaryDomains = (
  primary: LabResults["domain"],
  raw: unknown
): NonNullable<LabResults["domain"]>[] => {
  if (!Array.isArray(raw)) return [];
  const kept: NonNullable<LabResults["domain"]>[] = [];
  for (const entry of raw) {
    const domain = String(entry).trim().toLowerCase() as NonNullable<LabResults["domain"]>;
    if (!ALLOWED_DOMAINS.includes(domain)) continue;
    if (domain === primary) continue;
    if (kept.includes(domain)) continue;
    kept.push(domain);
    if (kept.length === 2) break;
  }
  return kept;
};

export const runLabAgent = async (inputs: LabAgentInputs): Promise<LabAgentOutcome> => {
  if (!inputs.client) return { message: "Real-world simulations need an AI connection.", skipped: true };
  // Unpacked under the names the body already uses, so each domain block still
  // reads as a direct call to the tool it needs. These shadow the imports.
  const {
    listTargets, probeLabs, runCheminfo, runDock, runCircuit, runPhysicsCheck, runMaterialLookup,
    runMathSolve, runMathCalc, runStatsPower, runMarketSize, runUnitEconomics,
    runBeamBending, runColumnBuckling, runHeatConduction,
    fetchChemblBioactivity, fetchClinicalTrials, fetchDiseaseTargets, fetchOpenFda, fetchSecEdgar,
    fetchGithubRepos, fetchUniProtTarget, fetchWorldBankIndicator, fetchEuropePmc, fetchScholarlyPapers,
  } = inputs.tools ?? realLabTools;
  const probe = await probeLabs({ pythonPath: inputs.pythonPath, signal: inputs.signal });
  let targetsProblem: string | undefined;
  const targets = listTargets(undefined, { onProblem: (problem) => { targetsProblem = problem.message; } });
  const foundCompounds = (inputs.compoundChecks ?? []).filter((item) => item.found && item.smiles).slice(0, 2);

  // 1) Ask the AI to classify the idea. For "drug", pick disease + best receptor.
  // For "circuit", the AI returns a small SPICE netlist. For "physics", up to 3
  // claims as formula + substitutions + target. For "biology", disease + a
  // protein/gene query for UniProt.
  const receptorList = targets.map((target) => `- ${target.key}: ${target.label} — ${target.diseaseHints.join(", ")}`).join("\n");
  const prompt = `This is an invention / idea simulator. Any human can bring any idea — a drug, a gadget, a business, a piece of software, a new material, a bridge, a formula — and we will test it against reality with real tools (molecular docking, circuit solvers, dimensional physics, Monte-Carlo economics, closed-form engineering, symbolic maths, public databases).

Idea: "${inputs.parsedIdea.title}".
${inputs.parsedIdea.summary.slice(0, 600)}

Classify the idea's PRIMARY domain AND, if the idea genuinely spans multiple, list up to 2 SECONDARY domains to run alongside it (e.g. a satellite thruster is primary=physics, secondary=[engineering, business]; a SaaS idea is primary=business, secondary=[software]; a bridge is primary=engineering, secondary=[business]).

Classify by WHAT DECIDES WHETHER IT WORKS, not by the words used. The word "product", "business", "service" or "app" describes how something is sold, never what makes it work, so it must not by itself send you to business. Ask instead: if this failed, which science would explain the failure? That science is the primary domain, and business belongs in secondary.

Many people describe a GOAL rather than a design: "find a cure for asthma", "a product to help my hair grow thicker", "something to make batteries last longer". These name an outcome and no mechanism. Do NOT read a missing mechanism as a business idea, and do NOT treat it as unclassifiable — inventing the mechanism is this tool's job, and it cannot invent one without the right laboratory. Pick the domain that governs the outcome so the real tools can run:
- "a product to help my hair grow thicker" → primary=drug (hair-follicle pharmacology: androgen receptor, 5-alpha-reductase, prostaglandin and vasodilator pathways), secondary=[business]
- "find a cure for asthma" → primary=drug (airway inflammation targets), secondary=[biology, business]
- "something to make batteries last longer" → primary=chemistry (electrode and electrolyte chemistry), secondary=[physics, business]
- "a way to cool a house without air conditioning" → primary=physics (heat transfer), secondary=[engineering, business]

For a goal like this, fill in the primary domain's schema with your best concrete opening guess — a real disease term, a real receptor from the allowlist, real starting compounds — so the laboratory has something to measure on the first pass. The exploration stage will then invent and test alternatives against it. Never leave the schema empty because the person did not supply a mechanism.

Domains:
- drug — a chemical compound or formulation whose feasibility turns on binding, pharmacology or safety
- circuit — an electronic device whose feasibility turns on voltages, currents or circuit behaviour
- physics — a device or claim whose feasibility turns on a physical law (mechanics, thermodynamics, optics, energy balance)
- biology — a biological target, protein or pathway without a small molecule
- business — a product, service, market or venture whose feasibility turns on money, demand or unit economics
- math — a mathematical claim, equation, optimisation or statistical design (power, sample size, probability)
- engineering — a mechanical or structural device whose feasibility turns on stress, deflection, buckling, or heat flow
- chemistry — a molecule, reagent, sensor, coating, or material whose feasibility turns on what a substance is and what it is made of, rather than on stress or circuits. Use this for chemical detection and new materials.
- software, general — code, apps, services, or anything the above do not fit

Then, for the matching domain, give the inputs to run:

- drug: {"disease": "short term for ClinicalTrials / Open Targets, for example 'migraine'", "receptor_key": "one of [${targets.map((t) => t.key).join(", ")}] or null"}
- circuit: {"netlist": [{"kind": "V"|"R"|"I"|"C"|"L"|"OA", "name": "...", "nodes": ["node1","node2",...], "value": number}], "description": "what the circuit does"} using node names (strings, 0 or gnd is ground). Keep to 2-8 components, realistic values.
- physics: {"checks": [{"claim": "...", "formula": "expression using unit symbols and physical constants", "substitutions": {"var": "value * unit"}, "target": "value * unit", "tolerance_pct": 5}]} with up to 3 checks. Unit names: m,km,cm,mm,um,nm,g,kg,mg,ug,ng,ton,s,ms,us,ns,hr,day,year,A,mA,uA,V_volts,mV,kV,Hz,kHz,MHz,GHz,Ohm,kOhm,MOhm,uF,nF,pF,Farad,mH,uH,Henry,Tesla,Wb,J,kJ,MJ,cal,kcal,eV,kWh,Wh,BTU,W,kW,MW,GW,N,Pa,kPa,MPa,GPa,bar,atm,K,mol,mmol,rad,deg,L,mL,uL,Molar,mM,uM,nM. Constants: c_light, g_earth, G_grav, h_planck, hbar, k_B, N_A, R_gas, q_e, epsilon_0, mu_0, m_e, m_p, sigma_SB, F_faraday.
- biology: {"disease": "...", "protein_query": "gene or protein name for UniProt, for example 'SCN1A' or 'serotonin receptor'"}
- business: {"country_iso3": "GBR, USA, …", "market": {"population": {"low":number,"likely":number,"high":number}, "addressable_share": {"low":0.01,"likely":0.05,"high":0.2}, "spend_per_user_per_year": {"low":number,"likely":number,"high":number}, "sam_share": {...}, "som_share": {...}, "currency": "GBP|USD|EUR"}, "unit_economics": {"arpu_per_month": number, "gross_margin_pct": 0-100, "churn_per_month": 0-1, "cac": number}, "competitors_search_term": "short phrase for SEC EDGAR + GitHub"}
- math: {"solve": [{"description": "...", "equation": "x**2 - 5*x + 6", "unknown": "x"}], "calc": [{"description":"...","operation":"integrate|differentiate|simplify|limit","expression":"sin(x)*x","variable":"x","point":"0"}], "power": [{"description":"...","kind":"t_test|proportion","effect_size":0.5,"p1":0.1,"p2":0.2,"alpha":0.05,"power":0.8}]} with up to 3 items per list.
- chemistry: {"compounds": [{"name": "common name", "smiles": "valid SMILES for the molecule"}], "materials": ["engineering material names, for example '6061 aluminium' or 'PTFE'"]} with up to 4 compounds and 4 materials. Give real SMILES for real substances; omit a compound rather than inventing a structure.
- engineering: {"beams": [{"title":"...","length_m":number,"width_m":number,"height_m":number,"load_N_per_m":number,"youngs_modulus_Pa":200e9,"yield_strength_Pa":250e6}], "columns":[{"title":"...","length_m":number,"width_m":number,"height_m":number,"youngs_modulus_Pa":200e9,"end_conditions":"pin-pin|fixed-pin|fixed-fixed|fixed-free"}], "heat":[{"title":"...","thermal_conductivity_W_per_mK":number,"area_m2":number,"thickness_m":number,"delta_T_K":number}]} with up to 2 items per list.

Receptor allowlist:
${receptorList || "(none bundled)"}

Return only JSON: {"domain": "primary_domain", "secondary_domains": ["domain2","domain3"], "data": { ...schema for PRIMARY ... }, "secondary_data": { "domain2": { ...schema... }, "domain3": { ...schema... } }}. Omit secondary_* fields if there is no clear secondary. Always fill in CONCRETE values, never placeholders.`;

  let domain: LabResults["domain"] = "general";
  let primaryData: RouterItem = {};
  let secondaryDomains: NonNullable<LabResults["domain"]>[] = [];
  let secondaryData: Record<string, RouterItem> = {};
  let routingProblem: string | undefined;
  try {
    const reply = await inputs.client.chat(
      [
        { role: "system", content: "You are the domain router for a universal invention simulator. Classify the idea and fill in concrete inputs for every domain you pick. Return only JSON." },
        { role: "user", content: prompt },
      ],
      { signal: inputs.signal, maxTokens: 7000 }
    );
    const parsed = parseJson<{ domain?: string; secondary_domains?: string[]; data?: RouterItem; secondary_data?: Record<string, RouterItem> }>(String(reply));
    if (ALLOWED_DOMAINS.includes(String(parsed.domain) as NonNullable<LabResults["domain"]>)) domain = parsed.domain as LabResults["domain"];
    primaryData = parsed.data ?? {};
    secondaryDomains = pickSecondaryDomains(domain, parsed.secondary_domains);
    secondaryData = parsed.secondary_data ?? {};
  } catch (error) {
    // The AI did not return parseable JSON, or the call itself failed; carry
    // on in "general" mode, but say so (below) instead of running fewer labs
    // with no explanation. A stopped run is not a routing failure.
    if (!inputs.signal?.aborted) routingProblem = error instanceof Error ? error.message.slice(0, 160) : "failed";
  }

  const results: LabResults = {
    domain,
    ran: {
      bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
      circuit: false, physics: false, fda: false, protein: false, papers: false,
      market: false, unitEconomics: false, secEdgar: false, github: false,
      worldBank: false, math: false, engineering: false, europePmc: false,
      explorer: false, materials: false,
    },
    skipped: [],
    compounds: [],
  };
  if (routingProblem) {
    results.skipped!.push(`Domain routing failed (${routingProblem}), so only the general checks ran.`);
  }
  if (targetsProblem) {
    // Recorded for every domain: the empty list also went into the router's
    // receptor allowlist, and the drug labs run for "general" ideas too.
    results.skipped!.push(`Docking targets: the receptors folder could not be read (${targetsProblem}), so no receptor was offered.`);
  }
  /**
   * Why a public database returned nothing. The fetchers return null both for
   * "no record" and for a failed request; this is how the second reaches the
   * report. One note per distinct reason: the World Bank is asked twice, and
   * one outage is one line.
   */
  const sourceFailed = (failure: SourceFailure) => {
    const note = describeSourceFailure(failure);
    if (!results.skipped!.includes(note)) results.skipped!.push(note);
  };

  /**
   * Every laboratory for one domain, with that domain's own inputs.
   *
   * Called once for the primary domain and once for each secondary the router
   * picked, so a single run can measure an idea in every discipline it was
   * judged to span: a thruster gets its physics checked, its bracket sized and
   * its unit economics modelled, in one pass, by this code.
   *
   * It used to be two bodies of code. The primary path was this, and a
   * separate runSecondary re-implemented three of the ten domains for the
   * secondary path. The copies had already drifted — the primary path records
   * a lab failure in `skipped`, the secondary path swallowed it with a bare
   * catch — and the other seven domains had no secondary implementation at
   * all, so an idea the router called part-chemistry got no chemistry.
   */
  const runDomainLabs = async (
    activeDomain: NonNullable<LabResults["domain"]>,
    data: RouterItem
  ): Promise<void> => {
    // ------------------------------------------------- DRUG DOMAIN
    if (activeDomain === "drug" || (activeDomain === "general" && foundCompounds.length > 0)) {
      const disease = String(data.disease ?? "").trim().slice(0, 60);
      const requested = data.receptor_key == null ? null : String(data.receptor_key).trim();
      let receptorKey: string | null = null;
      if (requested && targets.find((target) => target.key === requested)) receptorKey = requested;
      if (!receptorKey && disease) {
        const matched = matchReceptors(disease, targets)[0];
        if (matched) receptorKey = matched.key;
      }
      if (!results.disease) results.disease = disease || undefined;

      for (const found of foundCompounds) {
        const compound: LabCompound = { name: found.name, smiles: found.smiles, pubchemUrl: found.url };
        if (probe.canCheminfo && found.smiles) {
          try {
            compound.cheminfo = await runCheminfo(found.smiles, { pythonPath: inputs.pythonPath, signal: inputs.signal });
            results.ran.cheminfo = true;
          } catch (error) {
            results.skipped!.push(`Cheminformatics for ${found.name}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
          }
        }
        try {
          const chembl = await fetchChemblBioactivity(found.name, { signal: inputs.signal, onFailure: sourceFailed });
          if (chembl) {
            compound.chembl = {
              chemblId: chembl.chemblId,
              activityCount: chembl.activityCount,
              topTargets: chembl.topTargets.map((target) => ({ target: target.target, measurement: target.measurement, value: target.value, units: target.units })),
              url: chembl.url,
            };
            results.ran.bioactivity = true;
          }
        } catch (error) {
          results.skipped!.push(`ChEMBL for ${found.name}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
        if (probe.canDock && receptorKey && found.smiles && !inputs.skip?.disableDocking) {
          const dockSmiles = (found.smiles.includes(".") ? found.smiles.split(".").sort((a, b) => b.length - a.length)[0] : found.smiles).trim();
          try {
            const dock = await runDock(dockSmiles, receptorKey, { pythonPath: inputs.pythonPath, signal: inputs.signal });
            compound.docking = [{
              targetKey: dock.target.key,
              targetLabel: dock.target.label,
              targetDescription: dock.target.description,
              uniprot: dock.target.uniprot,
              pdb: dock.target.pdb,
              bestAffinity: dock.bestAffinity,
              poses: dock.poses.map((pose) => pose.affinityKcalPerMol),
              referenceName: dock.reference?.name,
              referenceAffinity: dock.reference?.bestAffinity,
              exhaustiveness: dock.exhaustiveness,
              seconds: dock.seconds,
            }];
            results.ran.docking = true;
          } catch (error) {
            results.skipped!.push(`Docking for ${found.name}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
          }
        }
        results.compounds.push(compound);
      }
      // openFDA
      results.fda = [];
      for (const found of foundCompounds) {
        try {
          const info = await fetchOpenFda(found.name, { signal: inputs.signal, onFailure: sourceFailed });
          if (info) {
            results.fda.push({
              brandName: info.label?.brandName,
              genericName: info.label?.genericName,
              indications: info.label?.indications,
              warnings: info.label?.warnings,
              contraindications: info.label?.contraindications,
              totalAdverseReports: info.adverse?.totalReports,
              topReactions: info.adverse?.topReactions,
              url: info.label?.url ?? info.adverse?.queryUrl ?? `https://www.accessdata.fda.gov/scripts/cder/daf/`,
            });
            results.ran.fda = true;
          }
        } catch (error) {
          results.skipped!.push(`openFDA for ${found.name}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      // ClinicalTrials + OpenTargets + UniProt for the first receptor's UniProt
      try {
        const terms = foundCompounds[0] ? [foundCompounds[0].name] : [];
        if (disease) terms.push(disease);
        const trials = await fetchClinicalTrials(terms, { signal: inputs.signal, onFailure: sourceFailed, limit: 6 });
        if (trials) {
          results.clinicalTrials = { queryTerms: terms, totalCount: trials.totalCount, queryUrl: trials.queryUrl, trials: trials.trials };
          results.ran.trials = true;
        }
      } catch (error) {
        results.skipped!.push(`ClinicalTrials.gov: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
      }
      if (disease) {
        try {
          const ot = await fetchDiseaseTargets(disease, { signal: inputs.signal, onFailure: sourceFailed });
          if (ot) {
            results.diseaseTargets = { diseaseName: ot.name, efoId: ot.efoId, url: ot.url, targetCount: ot.targetCount, topTargets: ot.topTargets };
            results.ran.targets = true;
          }
        } catch (error) {
          results.skipped!.push(`Open Targets: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      if (receptorKey) {
        const target = targets.find((item) => item.key === receptorKey);
        if (target?.uniprot) {
          try {
            const protein = await fetchUniProtTarget(target.uniprot, { signal: inputs.signal, onFailure: sourceFailed });
            if (protein) {
              results.proteins = [{ accession: protein.accession, id: protein.id, name: protein.name, geneSymbol: protein.geneSymbol, organism: protein.organism, length: protein.length, url: protein.url }];
              results.ran.protein = true;
            }
          } catch (error) {
            results.skipped!.push(`UniProt: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
          }
        }
      }
    }

    // ------------------------------------------------- CIRCUIT DOMAIN
    if (activeDomain === "circuit" && Array.isArray(data.netlist) && probe.canCircuit) {
      try {
        const circuit = await runCircuit(data.netlist, { pythonPath: inputs.pythonPath, signal: inputs.signal });
        results.circuits = [{
          title: inputs.parsedIdea.title.slice(0, 80),
          description: String(data.description ?? "").slice(0, 300),
          nodeVoltages: circuit.nodeVoltages,
          elements: circuit.elements,
          totalResistorPowerW: circuit.totalResistorPowerW,
        }];
        results.ran.circuit = true;
      } catch (error) {
        results.skipped!.push(`Circuit simulation: ${error instanceof Error ? error.message.slice(0, 160) : "failed"}`);
      }
    }

    // ------------------------------------------------- PHYSICS DOMAIN
    if ((activeDomain === "physics" || activeDomain === "circuit") && Array.isArray(data.checks) && probe.canPhysics) {
      results.physicsChecks = [];
      for (const raw of data.checks.slice(0, 3) as Record<string, unknown>[]) {
        try {
          const subs = (raw.substitutions ?? {}) as Record<string, string>;
          const outcome = await runPhysicsCheck({
            formula: String(raw.formula ?? ""),
            substitutions: subs,
            target: raw.target as string | undefined,
            tolerancePct: raw.tolerance_pct == null ? 5 : Number(raw.tolerance_pct),
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.physicsChecks.push({
            claim: String(raw.claim ?? raw.formula ?? "").slice(0, 200),
            formula: String(raw.formula ?? ""),
            substitutions: subs,
            target: raw.target as string | undefined,
            siValue: outcome.siValue,
            dimensions: outcome.dimensions,
            targetDimensions: outcome.targetDimensions,
            dimensionsMatch: outcome.dimensionsMatch,
            ratioActualOverTarget: outcome.ratioActualOverTarget,
            withinTolerance: outcome.withinTolerance,
            error: outcome.error,
          });
          if (!outcome.error) results.ran.physics = true;
        } catch (error) {
          results.skipped!.push(`Physics check: ${error instanceof Error ? error.message.slice(0, 160) : "failed"}`);
        }
      }
    }

    // ------------------------------------------------- BIOLOGY DOMAIN
    if (activeDomain === "biology") {
      const disease = String(data.disease ?? "").trim().slice(0, 60);
      if (!results.disease) results.disease = disease || undefined;
      const query = String(data.protein_query ?? "").trim().slice(0, 80);
      if (query) {
        try {
          const protein = await fetchUniProtTarget(query, { signal: inputs.signal, onFailure: sourceFailed });
          if (protein) {
            results.proteins = [{ accession: protein.accession, id: protein.id, name: protein.name, geneSymbol: protein.geneSymbol, organism: protein.organism, length: protein.length, url: protein.url }];
            results.ran.protein = true;
          }
        } catch (error) {
          results.skipped!.push(`UniProt: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      if (disease) {
        try {
          const ot = await fetchDiseaseTargets(disease, { signal: inputs.signal, onFailure: sourceFailed });
          if (ot) {
            results.diseaseTargets = { diseaseName: ot.name, efoId: ot.efoId, url: ot.url, targetCount: ot.targetCount, topTargets: ot.topTargets };
            results.ran.targets = true;
          }
        } catch (error) {
          results.skipped!.push(`Open Targets: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
    }

    // ------------------------------------------------- BUSINESS DOMAIN
    if (activeDomain === "business") {
      const marketInput = data.market as RouterMarketInput | undefined;
      if (marketInput?.population && marketInput?.addressable_share && marketInput?.spend_per_user_per_year && marketInput?.sam_share && marketInput?.som_share && probe.canBusiness) {
        try {
          const market = await runMarketSize({
            population: marketInput.population,
            addressableShare: marketInput.addressable_share,
            spendPerUserPerYear: marketInput.spend_per_user_per_year,
            samShare: marketInput.sam_share,
            somShare: marketInput.som_share,
            currency: String(marketInput.currency ?? "GBP"),
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.marketSize = {
            currency: String(market.currency), trials: Number(market.trials),
            tam: market.tam as LabMarketSize["tam"], sam: market.sam as LabMarketSize["sam"], som: market.som as LabMarketSize["som"],
          };
          results.ran.market = true;
        } catch (error) {
          results.skipped!.push(`Market size: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      const econInput = data.unit_economics as Record<string, unknown> | undefined;
      if (econInput?.arpu_per_month && econInput?.gross_margin_pct && econInput?.churn_per_month != null && econInput?.cac != null && probe.canBusiness) {
        try {
          const econ = await runUnitEconomics({
            arpuPerMonth: Number(econInput.arpu_per_month),
            grossMarginPct: Number(econInput.gross_margin_pct),
            churnPerMonth: Number(econInput.churn_per_month),
            cac: Number(econInput.cac),
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.unitEconomics = {
            arpuPerMonth: Number(econ.arpu_per_month), grossMarginPct: Number(econ.gross_margin_pct),
            churnPerMonth: Number(econ.churn_per_month), cac: Number(econ.cac),
            monthlyContributionMargin: Number(econ.monthly_contribution_margin),
            expectedLifetimeMonths: Number(econ.expected_lifetime_months),
            ltv: Number(econ.ltv), ltvToCac: econ.ltv_to_cac == null ? undefined : Number(econ.ltv_to_cac),
            paybackMonths: Number(econ.payback_months), verdict: String(econ.verdict) as LabUnitEconomics["verdict"],
          };
          results.ran.unitEconomics = true;
        } catch (error) {
          results.skipped!.push(`Unit economics: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      const country = String(data.country_iso3 ?? "GBR").trim().toUpperCase().slice(0, 3);
      if (/^[A-Z]{3}$/.test(country)) {
        results.worldBank = [];
        for (const indicator of ["SP.POP.TOTL", "NY.GDP.PCAP.CD"]) {
          const hit = await fetchWorldBankIndicator(country, indicator, { signal: inputs.signal, onFailure: sourceFailed });
          if (hit) { results.worldBank.push(hit); results.ran.worldBank = true; }
        }
        if (results.worldBank.length === 0) delete results.worldBank;
      }
      const term = String(data.competitors_search_term ?? inputs.parsedIdea.title.split(/\s+/).slice(0, 4).join(" ")).trim();
      if (term) {
        const sec = await fetchSecEdgar(term, { signal: inputs.signal, onFailure: sourceFailed, limit: 6 });
        if (sec) { results.secEdgar = sec; results.ran.secEdgar = true; }
        const github = await fetchGithubRepos(term, { signal: inputs.signal, onFailure: sourceFailed, limit: 5 });
        if (github) { results.githubRepos = github; results.ran.github = true; }
      }
    }

    // ------------------------------------------------- MATH / STATISTICS DOMAIN
    if (activeDomain === "math" && probe.canMath) {
      results.mathResults = [];
      for (const raw of (Array.isArray(data.solve) ? data.solve : []).slice(0, 3) as RouterItem[]) {
        try {
          const out = await runMathSolve({ equation: String(raw.equation ?? ""), unknown: String(raw.unknown ?? "x") }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          const solutions = (out.solutions as MathSolution[] | undefined ?? []).map((item) => item.numeric != null ? Number(item.numeric).toPrecision(5) : String(item.exact));
          results.mathResults.push({ kind: "solve", description: String(raw.description ?? raw.equation ?? ""), input: `${raw.equation} = 0, for ${raw.unknown ?? "x"}`, output: solutions.join(", "), details: out });
          results.ran.math = true;
        } catch (error) {
          results.skipped!.push(`Math solve: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      for (const raw of (Array.isArray(data.calc) ? data.calc : []).slice(0, 3) as RouterItem[]) {
        try {
          const out = await runMathCalc({
            operation: raw.operation as MathCalcOperation, expression: String(raw.expression ?? ""),
            variable: String(raw.variable ?? "x"), point: raw.point as string | undefined,
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.mathResults.push({ kind: "calc", description: String(raw.description ?? raw.expression ?? ""), input: `${raw.operation} of ${raw.expression}`, output: String(out.result_exact), details: out });
          results.ran.math = true;
        } catch (error) {
          results.skipped!.push(`Math calc: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      for (const raw of (Array.isArray(data.power) ? data.power : []).slice(0, 2) as RouterItem[]) {
        try {
          const out = await runStatsPower({
            kind: raw.kind as StatsPowerKind, effectSize: raw.effect_size == null ? undefined : Number(raw.effect_size),
            p1: raw.p1 == null ? undefined : Number(raw.p1), p2: raw.p2 == null ? undefined : Number(raw.p2),
            alpha: raw.alpha == null ? undefined : Number(raw.alpha), power: raw.power == null ? undefined : Number(raw.power),
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.mathResults.push({ kind: "power", description: String(raw.description ?? "Sample size"), input: raw.kind === "proportion" ? `p1=${raw.p1}, p2=${raw.p2}` : `Cohen's d=${raw.effect_size}`, output: `n = ${out.sample_size_per_arm} per arm (${out.total_sample_size} total)`, details: out });
          results.ran.math = true;
        } catch (error) {
          results.skipped!.push(`Stats power: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
    }

    // ------------------------------------------------- ENGINEERING DOMAIN
    if (activeDomain === "engineering" && probe.canEngineering) {
      results.engineeringChecks = [];
      for (const raw of (Array.isArray(data.beams) ? data.beams : []).slice(0, 2) as RouterItem[]) {
        try {
          const out = await runBeamBending({
            length_m: Number(raw.length_m), width_m: Number(raw.width_m), height_m: Number(raw.height_m),
            load_N_per_m: Number(raw.load_N_per_m),
            youngs_modulus_Pa: Number(raw.youngs_modulus_Pa ?? 200e9),
            yield_strength_Pa: Number(raw.yield_strength_Pa ?? 250e6),
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.engineeringChecks.push({
            title: String(raw.title ?? "Beam bending"), kind: "beam",
            inputs: { length_m: Number(raw.length_m), width_m: Number(raw.width_m), height_m: Number(raw.height_m), load_N_per_m: Number(raw.load_N_per_m) },
            outputs: {
              max_bending_stress_MPa: Number((out.max_bending_stress_MPa as number).toFixed(2)),
              max_deflection_mm: Number((out.max_deflection_mm as number).toFixed(3)),
              safety_factor: Number((out.safety_factor as number).toFixed(2)),
            },
            verdict: String(out.safety_verdict),
            formula: "σ = M·c/I; δ = 5wL⁴/(384EI)",
          });
          results.ran.engineering = true;
        } catch (error) {
          results.skipped!.push(`Beam bending: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      for (const raw of (Array.isArray(data.columns) ? data.columns : []).slice(0, 2) as RouterItem[]) {
        try {
          const out = await runColumnBuckling({
            length_m: Number(raw.length_m), width_m: Number(raw.width_m), height_m: Number(raw.height_m),
            youngs_modulus_Pa: Number(raw.youngs_modulus_Pa ?? 200e9),
            end_conditions: String(raw.end_conditions ?? "pin-pin"),
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.engineeringChecks.push({
            title: String(raw.title ?? "Column buckling"), kind: "column",
            inputs: { length_m: Number(raw.length_m), width_m: Number(raw.width_m), height_m: Number(raw.height_m), end_conditions: String(raw.end_conditions ?? "pin-pin") },
            outputs: { euler_critical_load_kN: Number((out.euler_critical_load_kN as number).toFixed(1)), effective_length_m: Number(out.effective_length_m) },
            formula: "Pcr = π²·E·I / (K·L)²",
          });
          results.ran.engineering = true;
        } catch (error) {
          results.skipped!.push(`Column buckling: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
      for (const raw of (Array.isArray(data.heat) ? data.heat : []).slice(0, 2) as RouterItem[]) {
        try {
          const out = await runHeatConduction({
            thermal_conductivity_W_per_mK: Number(raw.thermal_conductivity_W_per_mK),
            area_m2: Number(raw.area_m2), thickness_m: Number(raw.thickness_m), delta_T_K: Number(raw.delta_T_K),
          }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.engineeringChecks.push({
            title: String(raw.title ?? "Conductive heat flow"), kind: "heat_conduction",
            inputs: { thermal_conductivity_W_per_mK: Number(raw.thermal_conductivity_W_per_mK), area_m2: Number(raw.area_m2), thickness_m: Number(raw.thickness_m), delta_T_K: Number(raw.delta_T_K) },
            outputs: { heat_flow_W: Number((out.heat_flow_W as number).toFixed(2)), thermal_resistance_K_per_W: Number((out.thermal_resistance_K_per_W as number).toFixed(3)) },
            formula: "q = k·A·ΔT / L",
          });
          results.ran.engineering = true;
        } catch (error) {
          results.skipped!.push(`Heat conduction: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }
    }

    // ------------------------------------------------- CHEMISTRY / MATERIALS DOMAIN
    //
    // Added because the router's own prompt invites "a new material" but had no
    // domain to route it to. A real test exposed the gap: an idea for a
    // colorimetric lead-detection strip — squarely a chemistry problem — was
    // classified "business", so RDKit and the materials table never ran even
    // though both were installed and working. The analysis still reached a sound
    // conclusion by other means, but it reached it without ever looking at the
    // chemistry.
    if (activeDomain === "chemistry") {
      const compounds = (Array.isArray(data.compounds) ? data.compounds : []).slice(0, 4) as (RouterItem | null | undefined)[];
      for (const raw of compounds) {
        const smiles = String(raw?.smiles ?? "").trim();
        const name = String(raw?.name ?? "").trim() || "unnamed compound";
        if (!smiles) continue;
        if (!probe.canCheminfo) {
          results.skipped!.push(`Cheminfo for ${name}: the chemistry toolkit (RDKit) is not installed.`);
          continue;
        }
        try {
          const info = await runCheminfo(smiles, { pythonPath: inputs.pythonPath, signal: inputs.signal });
          results.compounds.push({ name, smiles, cheminfo: info });
          results.ran.cheminfo = true;
        } catch (error) {
          results.skipped!.push(`Cheminfo for ${name}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
        }
      }

      const materialNames = (Array.isArray(data.materials) ? data.materials : []).slice(0, 4) as unknown[];
      if (materialNames.length) {
        results.materials = [];
        for (const entry of materialNames) {
          const name = String(entry ?? "").trim();
          if (!name) continue;
          try {
            const found = await runMaterialLookup({ name }, { pythonPath: inputs.pythonPath, signal: inputs.signal });
            // No error branch here: runOneShot throws when the lab reports one,
            // so a miss arrives in the catch below, which is where the skipped
            // note is recorded. A check on found.error would read as a handled
            // case while never running.
            // Typed throughout, deliberately. These reads were `(found as any).x`,
            // so when the lab's field names changed the compiler said nothing and
            // every property would have silently become null in the report.
            results.materials.push({
              query: name,
              key: String(found.key ?? name),
              provenance: String(found.provenance ?? "curated"),
              densityKgPerM3: found.densityKgPerM3 ?? null,
              youngsModulusPa: found.youngsModulusPa ?? null,
              yieldStrengthPa: found.yieldStrengthPa ?? null,
              thermalConductivityWPerMK: found.thermalConductivityWPerMK ?? null,
              meltingPointK: found.meltingPointK ?? null,
            });
            results.ran.materials = true;
          } catch (error) {
            results.skipped!.push(`Material "${name}": ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
          }
        }
      }
    }
  };

  // The primary domain first, so where two disciplines write the same field
  // the primary's answer is the one that stands.
  const activeDomains: NonNullable<LabResults["domain"]>[] = [
    ...(domain ? [domain] : []),
    ...secondaryDomains,
  ];
  for (const activeDomain of activeDomains) {
    if (inputs.signal?.aborted) break;
    const isPrimary = activeDomain === domain;
    try {
      await runDomainLabs(activeDomain, isPrimary ? primaryData : secondaryData[activeDomain] ?? {});
    } catch (error) {
      // One discipline failing must not take the others down with it.
      results.skipped!.push(
        `${isPrimary ? "Primary" : "Secondary"} ${activeDomain}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`
      );
    }
  }

  // The disciplines the router judged this idea to span, recorded whether or
  // not each one had anything to measure, because a reader of the report is
  // entitled to know what it was judged against and the exploration stage
  // takes its own lead from the same list.
  if (secondaryDomains.length > 0) results.secondaryDomains = [...secondaryDomains];

  // ------------------------------------------------- EUROPE PMC (biology / drug / software fallback for deeper research)
  if (domain !== "business" && domain !== "math" && domain !== "engineering") {
    const term = [inputs.parsedIdea.title.split(/\s+/).slice(0, 5).join(" "), results.disease].filter(Boolean).join(" ").trim();
    if (term) {
      const pmc = await fetchEuropePmc(term, { signal: inputs.signal, onFailure: sourceFailed, limit: 4 });
      if (pmc && pmc.hits.length > 0) { results.europePmc = pmc; results.ran.europePmc = true; }
    }
  }

  // ------------------------------------------------- SCHOLARLY RESEARCH (every domain)
  try {
    const queryWords = [inputs.parsedIdea.title.split(/\s+/).slice(0, 6).join(" "), results.disease].filter(Boolean).join(" ").slice(0, 120);
    if (queryWords) {
      const papers = await fetchScholarlyPapers(queryWords, { signal: inputs.signal, onFailure: sourceFailed, limit: 4 });
      if (papers.length > 0) {
        results.papers = papers.map((paper) => ({ title: paper.title, authors: paper.authors, year: paper.year, venue: paper.venue, url: paper.url, citationCount: paper.citationCount, source: paper.source }));
        results.ran.papers = true;
      }
    }
  } catch (error) {
    results.skipped!.push(`Scholarly search: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
  }

  if (!probe.canDock && domain === "drug" && !inputs.skip?.disableDocking) results.skipped!.push(probe.installHint ?? "Docking tools (RDKit, Vina, Open Babel) are not installed.");
  if (!probe.canPhysics && (domain === "physics" || domain === "circuit")) results.skipped!.push("SymPy/scipy not installed, so physics checks did not run.");
  if (!probe.canCircuit && domain === "circuit") results.skipped!.push("numpy not installed, so circuit simulation did not run.");

  const ranSteps = Object.entries(results.ran).filter(([, ran]) => ran).map(([key]) => key);
  const bestDock = results.compounds.flatMap((item) => item.docking ?? []).sort((a, b) => a.bestAffinity - b.bestAffinity)[0];
  const message =
    ranSteps.length === 0
      ? "No real-world simulations ran — see the notes under Lab packs in Settings."
      : `Real-world simulations (${domain}): ${ranSteps.join(", ")}.` +
        (bestDock ? ` Best docking: ${bestDock.bestAffinity} kcal/mol for ${foundCompounds[0]?.name ?? "compound"} on ${bestDock.targetLabel}.` : "");
  return { message, labResults: results };
};

export const describeLabResults = (labResults: LabResults | null | undefined): string => {
  if (!labResults) return "Real-world simulations did not run.";
  const lines: string[] = [`Domain: ${labResults.domain ?? "general"}.`];
  for (const compound of labResults.compounds) {
    const parts: string[] = [`- ${compound.name}:`];
    if (compound.cheminfo) {
      const info = compound.cheminfo;
      parts.push(`QED ${info.qedDrugLikeness}, logP ${info.logP}, PSA ${info.polarSurfaceArea}.`);
      if (info.lipinskiBreaks.length) parts.push(`Breaks: ${info.lipinskiBreaks.join("; ")}.`);
      if (info.structuralAlerts.length) parts.push(`Alerts: ${info.structuralAlerts.map((alert) => alert.name).slice(0, 3).join("; ")}.`);
    }
    if (compound.chembl) {
      parts.push(`ChEMBL ${compound.chembl.chemblId}: ${compound.chembl.activityCount} measured bioactivities.`);
      const top = compound.chembl.topTargets.slice(0, 3).map((target) => `${target.target} ${target.measurement} ${target.value} ${target.units}`).join("; ");
      if (top) parts.push(`Measured: ${top}.`);
    }
    for (const dock of compound.docking ?? []) {
      parts.push(`Vina: ${dock.bestAffinity} kcal/mol against ${dock.targetLabel}` + (dock.referenceAffinity !== undefined ? ` (reference ${dock.referenceName}: ${dock.referenceAffinity} kcal/mol)` : "") + ".");
    }
    lines.push(parts.join(" "));
  }
  for (const fda of labResults.fda ?? []) {
    const bits = [`${fda.genericName ?? fda.brandName ?? ""}:`];
    if (fda.totalAdverseReports !== undefined) bits.push(`${fda.totalAdverseReports.toLocaleString("en-GB")} adverse-event reports on FAERS`);
    if (fda.topReactions?.length) bits.push(`top: ${fda.topReactions.slice(0, 3).map((reaction) => `${reaction.term} (${reaction.count})`).join(", ")}`);
    lines.push(`- openFDA: ${bits.join("; ")}`);
  }
  for (const protein of labResults.proteins ?? []) {
    lines.push(`- UniProt ${protein.accession} (${protein.id}): ${protein.name}${protein.length ? `, ${protein.length} aa` : ""}.`);
  }
  for (const circuit of labResults.circuits ?? []) {
    const voltages = Object.entries(circuit.nodeVoltages).map(([node, voltage]) => `${node}=${voltage}V`).join(", ");
    lines.push(`- Circuit DC solve: ${voltages}; total R power ${circuit.totalResistorPowerW} W.`);
  }
  for (const check of labResults.physicsChecks ?? []) {
    // A check with no target still evaluated: its value and dimensions are
    // known, there is just nothing to compare against. That used to fall
    // through to the last branch and print "off by undefined×", which a
    // reviewer in a real run read as the physics checks being broken. Saying
    // "no target supplied" is both true and more useful.
    const ratio = Number(check.ratioActualOverTarget);
    const verdict = check.error
      ? `error (${check.error})`
      : check.withinTolerance === true
        ? `matches (ratio ${check.ratioActualOverTarget})`
        : check.dimensionsMatch === false
          ? "dimension mismatch"
          : Number.isFinite(ratio)
            ? `off by ${ratio}×`
            : "computed, no target supplied to compare against";
    const shown = check.siMagnitude != null
      ? `${check.siMagnitude}${check.siUnit ? ` ${check.siUnit}` : ""}`
      : (check.siValue ?? "");
    lines.push(`- Physics: "${check.claim}" → ${verdict}; ${shown}`);
  }
  if (labResults.clinicalTrials) lines.push(`- ClinicalTrials.gov: ${labResults.clinicalTrials.totalCount} studies.`);
  if (labResults.diseaseTargets) {
    const top = labResults.diseaseTargets.topTargets.slice(0, 3).map((target) => target.symbol).join(", ");
    lines.push(`- Open Targets: ${labResults.diseaseTargets.targetCount} known targets for ${labResults.diseaseTargets.diseaseName}; top: ${top}.`);
  }
  if (labResults.papers?.length) lines.push(`- Papers (CrossRef/arXiv): ${labResults.papers.length} found.`);
  if (labResults.marketSize) {
    const m = labResults.marketSize;
    lines.push(`- Market (${m.currency}): TAM ${m.tam.p5.toLocaleString("en-GB")}–${m.tam.p95.toLocaleString("en-GB")} (median ${m.tam.median.toLocaleString("en-GB")}); SOM ${m.som.p5.toLocaleString("en-GB")}–${m.som.p95.toLocaleString("en-GB")}.`);
  }
  if (labResults.unitEconomics) {
    const e = labResults.unitEconomics;
    lines.push(`- Unit economics: ARPU ${e.arpuPerMonth}/mo @ ${e.grossMarginPct}% GM, churn ${(e.churnPerMonth * 100).toFixed(1)}%/mo → LTV ${e.ltv}, CAC ${e.cac}, LTV/CAC ${e.ltvToCac ?? "n/a"}, payback ${e.paybackMonths} months (${e.verdict}).`);
  }
  for (const wb of labResults.worldBank ?? []) {
    lines.push(`- World Bank ${wb.country} ${wb.year}: ${wb.indicatorName} = ${wb.value.toLocaleString("en-GB")}.`);
  }
  if (labResults.secEdgar?.hits?.length) lines.push(`- SEC EDGAR: ${labResults.secEdgar.totalMatches} filings mention the term; top companies include ${labResults.secEdgar.hits.slice(0, 3).map((hit) => hit.companyName.split("  ")[0]).join(", ")}.`);
  if (labResults.githubRepos?.repos?.length) lines.push(`- GitHub: ${labResults.githubRepos.total} public repos; top ${labResults.githubRepos.repos.slice(0, 3).map((repo) => `${repo.fullName} (★${repo.stars})`).join(", ")}.`);
  for (const result of labResults.mathResults ?? []) {
    lines.push(`- Math (${result.kind}): ${result.description} → ${result.output}`);
  }
  for (const check of labResults.engineeringChecks ?? []) {
    const outputs = Object.entries(check.outputs).map(([key, value]) => `${key.replace(/_/g, " ")}: ${value}`).join(", ");
    lines.push(`- Engineering (${check.kind}): ${check.title} → ${outputs}${check.verdict ? ` (${check.verdict})` : ""}.`);
  }
  if (labResults.europePmc?.hits?.length) lines.push(`- EuropePMC: ${labResults.europePmc.hits.length} matches (${labResults.europePmc.total} total hits).`);
  /**
   * Show the judge what the exploration actually invented.
   *
   * This was the missing link. The explorer proposes concrete mechanisms and
   * compounds, runs real tools against each and scores them on the numbers
   * that come back — and then none of it reached the stage that writes the
   * verdict. So a person who asked "a product to help my hair grow thicker"
   * was told No-go because the submission "describes only a goal with no
   * formulation or mechanism", while a dozen measured candidates for exactly
   * that mechanism sat unused. Inventing the mechanism is this tool's job;
   * throwing the invention away before judging it made the whole stage
   * pointless.
   */
  const explorer = labResults.explorer;
  if (explorer && explorer.candidates?.length) {
    // Equal scores are separated by how completely each candidate was tested,
    // matching the explorer's own ranking: on a tie, the one that stood up to
    // more checks is the better answer to put in front of a reader.
    const ranked = [...explorer.candidates].sort(
      (a, b) => b.score - a.score || (b.tested?.completeness ?? 0) - (a.tested?.completeness ?? 0)
    );
    const best = ranked[0];
    const tied = ranked.filter((c) => c.score === best.score).length;
    // A tie on score is only uninformative if the evidence behind the tied
    // candidates is equally thin. Where one of them stood up to more checks,
    // the ranking does separate them and saying otherwise throws that away.
    const coverageAlsoTied = ranked
      .filter((c) => c.score === best.score)
      .every((c) => (c.tested?.completeness ?? 0) === (best.tested?.completeness ?? 0));
    lines.push(
      `- Autonomous exploration invented and tested ${explorer.attempted} candidate approaches over ${explorer.rounds} round(s).`
    );
    lines.push(
      tied > 1 && tied === ranked.length && coverageAlsoTied
        ? `  All ${tied} scored ${best.score}/100 on equally complete testing, so the tools did not separate them: treat the ranking as uninformative.`
        : `  Best: "${best.title}" at ${best.score}/100${best.novel ? " (a newly designed structure, predicted only)" : ""}.`
    );
    for (const candidate of ranked.slice(0, 5)) {
      const marks = [`${candidate.score}/100`];
      // How much evidence the score rests on, next to the score itself. A 55
      // from one measurement and a 55 from five are not the same claim, and a
      // reader cannot tell them apart from the number alone.
      if (candidate.tested) {
        const total = candidate.tested.measured.length + candidate.tested.missing.length;
        marks.push(total ? `tested on ${candidate.tested.measured.length}/${total} checks` : "nothing testable proposed");
      }
      if (candidate.origin === "crossover") {
        const parents = (candidate.parentIds ?? [])
          .map((id) => explorer.candidates.find((other) => other.id === id)?.title)
          .filter(Boolean);
        marks.push(parents.length === 2 ? `combined from "${parents[0]}" and "${parents[1]}"` : "combined from two earlier candidates");
      }
      if (candidate.novel) marks.push("newly designed, never synthesised");
      if (candidate.smiles) marks.push(candidate.smiles.slice(0, 60));
      lines.push(`  · ${candidate.title} [${marks.join(" · ")}] — ${candidate.outcomes.slice(0, 3).join("; ") || "no measurements returned"}`);
    }
    const route = explorer.buildRoute;
    if (route && (route.steps.length || route.error)) {
      lines.push(`  ${describeBuildRoute(route as Parameters<typeof describeBuildRoute>[0]).split("\n").join("\n  ")}`);
    }
    const crossovers = ranked.filter((candidate) => candidate.origin === "crossover");
    if (crossovers.length) {
      lines.push(
        `  ${crossovers.length} of these ${crossovers.length === 1 ? "is a combination" : "are combinations"} of the two best-scoring approaches, taking a named feature from each: ${crossovers
          .map((candidate) => `"${candidate.title}" (${(candidate.inherited ?? []).join(" + ") || "features unstated"})`)
          .join("; ")}. A combination has never been built or tested by anyone — every figure for it is a computational prediction, and it must be reported as one.`
      );
    }
    if (best.tested?.missing.length) {
      lines.push(
        `  The leading candidate was not tested on: ${best.tested.missing.join("; ")}. Weigh its score against how much was actually measured, and say so if the evidence behind it is thin.`
      );
    }
    lines.push(
      `  These are candidate mechanisms this tool generated, each measured by the real tools above. When the person described a goal rather than a design, judge the BEST candidate here on its measurements — that is the answer to what they asked. Do not mark the idea down for failing to name a mechanism the person asked this tool to invent. Do say plainly that a newly designed structure is a computational prediction that nobody has made or tested.`
    );
  }
  return lines.length ? lines.join("\n") : "Real-world simulations ran but found nothing.";
};
