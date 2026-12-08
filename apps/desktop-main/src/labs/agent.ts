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

import type { CompoundCheck } from "../compound-check.js";
import type { ParsedIdeaInput } from "../db.js";
import type {
  LabResults,
  LabCompound,
  LabCircuitSim,
  LabPhysicsCheck,
  LabFdaInfo,
  LabProteinInfo,
  LabScholarPaper,
} from "../db.js";
import { fetchChemblBioactivity, fetchClinicalTrials, fetchDiseaseTargets } from "./biomed.js";
import { fetchOpenFda, fetchScholarlyPapers, fetchUniProtTarget } from "./external-data.js";
import {
  listTargets,
  probeLabs,
  runCheminfo,
  runCircuit,
  runDock,
  runPhysicsCheck,
  type TargetSite,
} from "./lab-runner.js";

type LLMClient = { chat: (messages: any, options?: any) => Promise<string> };

const parseJson = <T>(reply: string): T => {
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON in reply");
  return JSON.parse(match[0]) as T;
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
};

export type LabAgentOutcome = {
  message: string;
  skipped?: boolean;
  labResults?: LabResults;
};

export const runLabAgent = async (inputs: LabAgentInputs): Promise<LabAgentOutcome> => {
  if (!inputs.client) return { message: "Real-world simulations need an AI connection.", skipped: true };
  const probe = await probeLabs({ pythonPath: inputs.pythonPath, signal: inputs.signal });
  const targets = listTargets();
  const foundCompounds = (inputs.compoundChecks ?? []).filter((item) => item.found && item.smiles).slice(0, 2);

  // 1) Ask the AI to classify the idea. For "drug", pick disease + best receptor.
  // For "circuit", the AI returns a small SPICE netlist. For "physics", up to 3
  // claims as formula + substitutions + target. For "biology", disease + a
  // protein/gene query for UniProt.
  const receptorList = targets.map((target) => `- ${target.key}: ${target.label} — ${target.diseaseHints.join(", ")}`).join("\n");
  const prompt = `This idea is being evaluated: "${inputs.parsedIdea.title}".
${inputs.parsedIdea.summary.slice(0, 600)}

Classify the idea's primary domain for real-world simulation:
- drug — a chemical compound or formulation whose feasibility turns on binding, pharmacology or safety
- circuit — an electronic device whose feasibility turns on voltages, currents or circuit behaviour
- physics — a device or claim whose feasibility turns on a physical law (mechanics, thermodynamics, optics, energy balance)
- biology — a biological target, protein or pathway without a small molecule
- software, general — code, apps, services, or anything the above do not fit

Then, for the matching domain, give the inputs to run:

- drug: {"disease": "short term for ClinicalTrials / Open Targets, for example 'migraine'", "receptor_key": "one of [${targets.map((t) => t.key).join(", ")}] or null"}
- circuit: {"netlist": [{"kind": "V"|"R"|"I"|"C"|"L"|"OA", "name": "...", "nodes": ["node1","node2",...], "value": number}], "description": "what the circuit does"} using node names (strings, 0 or gnd is ground). Keep to 2-8 components, realistic values.
- physics: {"checks": [{"claim": "...", "formula": "expression using unit symbols and physical constants", "substitutions": {"var": "value * unit"}, "target": "value * unit", "tolerance_pct": 5}]} with up to 3 checks. Unit names: m,km,cm,mm,um,nm,g,kg,mg,ug,ng,ton,s,ms,us,ns,hr,day,year,A,mA,uA,V_volts,mV,kV,Hz,kHz,MHz,GHz,Ohm,kOhm,MOhm,uF,nF,pF,Farad,mH,uH,Henry,Tesla,Wb,J,kJ,MJ,cal,kcal,eV,kWh,Wh,BTU,W,kW,MW,GW,N,Pa,kPa,MPa,GPa,bar,atm,K,mol,mmol,rad,deg,L,mL,uL,Molar,mM,uM,nM. Constants: c_light, g_earth, G_grav, h_planck, hbar, k_B, N_A, R_gas, q_e, epsilon_0, mu_0, m_e, m_p, sigma_SB, F_faraday.
- biology: {"disease": "...", "protein_query": "gene or protein name for UniProt, for example 'SCN1A' or 'serotonin receptor'"}

Receptor allowlist:
${receptorList || "(none bundled)"}

Return only JSON: {"domain": "...", "data": { ...matching schema... }}`;

  let domain: LabResults["domain"] = "general";
  let data: Record<string, any> = {};
  try {
    const reply = await inputs.client.chat(
      [
        { role: "system", content: "You pick short search terms, SPICE-style component lists and physics formulas. Return only JSON." },
        { role: "user", content: prompt },
      ],
      { signal: inputs.signal, maxTokens: 1800 }
    );
    const parsed = parseJson<{ domain?: string; data?: Record<string, any> }>(String(reply));
    const allowedDomains = ["drug", "circuit", "physics", "biology", "software", "general"];
    if (allowedDomains.includes(String(parsed.domain))) domain = parsed.domain as LabResults["domain"];
    data = parsed.data ?? {};
  } catch {
    // The AI did not return parseable JSON; carry on in "general" mode.
  }

  const results: LabResults = {
    domain,
    ran: {
      bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
      circuit: false, physics: false, fda: false, protein: false, papers: false,
    },
    skipped: [],
    compounds: [],
  };

  // ------------------------------------------------- DRUG DOMAIN
  if (domain === "drug" || (domain === "general" && foundCompounds.length > 0)) {
    const disease = String(data.disease ?? "").trim().slice(0, 60);
    const requested = data.receptor_key == null ? null : String(data.receptor_key).trim();
    let receptorKey: string | null = null;
    if (requested && targets.find((target) => target.key === requested)) receptorKey = requested;
    if (!receptorKey && disease) {
      const matched = matchReceptors(disease, targets)[0];
      if (matched) receptorKey = matched.key;
    }
    results.disease = disease || undefined;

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
        const chembl = await fetchChemblBioactivity(found.name, { signal: inputs.signal });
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
        const info = await fetchOpenFda(found.name, { signal: inputs.signal });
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
      const trials = await fetchClinicalTrials(terms, { signal: inputs.signal, limit: 6 });
      if (trials) {
        results.clinicalTrials = { queryTerms: terms, totalCount: trials.totalCount, queryUrl: trials.queryUrl, trials: trials.trials };
        results.ran.trials = true;
      }
    } catch (error) {
      results.skipped!.push(`ClinicalTrials.gov: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
    }
    if (disease) {
      try {
        const ot = await fetchDiseaseTargets(disease, { signal: inputs.signal });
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
          const protein = await fetchUniProtTarget(target.uniprot, { signal: inputs.signal });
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
  if (domain === "circuit" && Array.isArray(data.netlist) && probe.canCircuit) {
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
  if ((domain === "physics" || domain === "circuit") && Array.isArray(data.checks) && probe.canPhysics) {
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
  if (domain === "biology") {
    const disease = String(data.disease ?? "").trim().slice(0, 60);
    results.disease = disease || undefined;
    const query = String(data.protein_query ?? "").trim().slice(0, 80);
    if (query) {
      try {
        const protein = await fetchUniProtTarget(query, { signal: inputs.signal });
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
        const ot = await fetchDiseaseTargets(disease, { signal: inputs.signal });
        if (ot) {
          results.diseaseTargets = { diseaseName: ot.name, efoId: ot.efoId, url: ot.url, targetCount: ot.targetCount, topTargets: ot.topTargets };
          results.ran.targets = true;
        }
      } catch (error) {
        results.skipped!.push(`Open Targets: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
      }
    }
  }

  // ------------------------------------------------- SCHOLARLY RESEARCH (every domain)
  try {
    const queryWords = [inputs.parsedIdea.title.split(/\s+/).slice(0, 6).join(" "), results.disease].filter(Boolean).join(" ").slice(0, 120);
    if (queryWords) {
      const papers = await fetchScholarlyPapers(queryWords, { signal: inputs.signal, limit: 4 });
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
    const verdict = check.error
      ? `error (${check.error})`
      : check.withinTolerance === true
        ? `matches (ratio ${check.ratioActualOverTarget})`
        : check.dimensionsMatch === false
          ? "dimension mismatch"
          : `off by ${check.ratioActualOverTarget}×`;
    lines.push(`- Physics: "${check.claim}" → ${verdict}; ${check.siValue ?? ""}`);
  }
  if (labResults.clinicalTrials) lines.push(`- ClinicalTrials.gov: ${labResults.clinicalTrials.totalCount} studies.`);
  if (labResults.diseaseTargets) {
    const top = labResults.diseaseTargets.topTargets.slice(0, 3).map((target) => target.symbol).join(", ");
    lines.push(`- Open Targets: ${labResults.diseaseTargets.targetCount} known targets for ${labResults.diseaseTargets.diseaseName}; top: ${top}.`);
  }
  if (labResults.papers?.length) lines.push(`- Papers (CrossRef/arXiv): ${labResults.papers.length} found.`);
  return lines.length ? lines.join("\n") : "Real-world simulations ran but found nothing.";
};
