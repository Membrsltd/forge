// The "Real-world simulations" step: identifies what a chemistry/pharma idea
// depends on, then runs real tools against it.
//
// - PubChem: already found for the modelling step; we reuse its SMILES.
// - The AI: picks a disease (from the idea's own wording) and a best-matching
//   receptor from the app's bundled target allowlist. No free-form code.
// - ChEMBL: measured bioactivity for the compound.
// - ClinicalTrials.gov: trials that have actually been run.
// - Open Targets: evidence linking disease to proteins.
// - RDKit: QED, logP, PSA, Lipinski/Veber, PAINS/BRENK alerts, BBB estimate.
// - AutoDock Vina: actual binding energy against the bundled receptor.

import type { CompoundCheck } from "../compound-check.js";
import type { ParsedIdeaInput } from "../db.js";
import type { LabResults, LabCompound } from "../db.js";
import { fetchChemblBioactivity, fetchClinicalTrials, fetchDiseaseTargets } from "./biomed.js";
import { listTargets, probeLabs, runCheminfo, runDock, type TargetSite } from "./lab-runner.js";

type LLMClient = { chat: (messages: any, options?: any) => Promise<string> };

const parseJson = <T>(reply: string): T => {
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON in reply");
  return JSON.parse(match[0]) as T;
};

/** Pick receptor keys whose declared disease hints overlap with the AI's disease word(s). */
const matchReceptors = (disease: string, targets: TargetSite[]): TargetSite[] => {
  const lower = ` ${disease.toLowerCase()} `;
  return targets.filter((target) => target.diseaseHints.some((hint) => lower.includes(` ${hint.toLowerCase()} `) || lower.includes(hint.toLowerCase())));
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
  const foundCompounds = (inputs.compoundChecks ?? []).filter((item) => item.found && item.smiles).slice(0, 2);
  if (foundCompounds.length === 0) {
    return { message: "No named compound was recognised, so the chemistry labs did not run.", skipped: true };
  }
  const probe = await probeLabs({ pythonPath: inputs.pythonPath, signal: inputs.signal });
  const targets = listTargets();

  // Ask the AI to name the primary disease and (if possible) the best-matching bundled receptor.
  const receptorList = targets.map((target) => `- ${target.key}: ${target.label} — ${target.diseaseHints.join(", ")}`).join("\n");
  const prompt = `This idea is being evaluated: "${inputs.parsedIdea.title}".
${inputs.parsedIdea.summary.slice(0, 500)}

Pick the primary disease or condition the idea is aimed at (one short term for a database query, for example "migraine" or "diabetes"). If none is clear, return an empty string.

Pick the best-matching receptor from this allowlist for the compound ${foundCompounds[0].name}. If none fits, use null.
${receptorList || "(no receptors bundled)"}

Return only JSON: {"disease": "...", "receptor_key": "..."|null}`;
  let disease = "";
  let receptorKey: string | null = null;
  try {
    const reply = await inputs.client.chat(
      [
        { role: "system", content: "You pick short search terms and allowlisted keys. Return only JSON." },
        { role: "user", content: prompt },
      ],
      { signal: inputs.signal, maxTokens: 200 }
    );
    const parsed = parseJson<{ disease?: string; receptor_key?: string | null }>(String(reply));
    disease = String(parsed.disease ?? "").trim().slice(0, 60);
    const requested = parsed.receptor_key == null ? null : String(parsed.receptor_key).trim();
    if (requested && targets.find((target) => target.key === requested)) receptorKey = requested;
  } catch {
    // The AI did not return the expected JSON; continue without the disease and target it picked.
  }
  if (!receptorKey && disease) {
    const matched = matchReceptors(disease, targets)[0];
    if (matched) receptorKey = matched.key;
  }

  const results: LabResults = {
    disease: disease || undefined,
    ran: { bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false },
    skipped: [],
    compounds: [],
  };

  for (const found of foundCompounds) {
    const compound: LabCompound = {
      name: found.name,
      smiles: found.smiles,
      pubchemUrl: found.url,
    };
    // Cheminformatics: RDKit descriptors, QED, Lipinski/Veber, PAINS/BRENK alerts.
    if (probe.canCheminfo && found.smiles) {
      try {
        const info = await runCheminfo(found.smiles, { pythonPath: inputs.pythonPath, signal: inputs.signal });
        compound.cheminfo = info;
        results.ran.cheminfo = true;
      } catch (error) {
        results.skipped!.push(`Cheminformatics for ${found.name}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
      }
    }
    // ChEMBL: actual measured bioactivities.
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
    // Docking: Vina against the matched bundled receptor.
    if (probe.canDock && receptorKey && found.smiles && !inputs.skip?.disableDocking) {
      // For a salt or co-crystal like ibuprofen lysine (two molecules joined by "."),
      // dock only the largest fragment: it is the active ingredient.
      const dockSmiles = (found.smiles.includes(".") ? found.smiles.split(".").sort((a, b) => b.length - a.length)[0] : found.smiles).trim();
      try {
        const dock = await runDock(dockSmiles, receptorKey, { pythonPath: inputs.pythonPath, signal: inputs.signal });
        compound.docking = [
          {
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
          },
        ];
        results.ran.docking = true;
      } catch (error) {
        results.skipped!.push(`Docking for ${found.name}: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
      }
    }
    results.compounds.push(compound);
  }

  // Clinical trials: compound + disease (best signal) or just compound.
  try {
    const terms = foundCompounds[0] ? [foundCompounds[0].name] : [];
    if (disease) terms.push(disease);
    const trials = await fetchClinicalTrials(terms, { signal: inputs.signal, limit: 6 });
    if (trials) {
      results.clinicalTrials = {
        queryTerms: terms,
        totalCount: trials.totalCount,
        queryUrl: trials.queryUrl,
        trials: trials.trials,
      };
      results.ran.trials = true;
    }
  } catch (error) {
    results.skipped!.push(`ClinicalTrials.gov: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
  }

  // Open Targets: which proteins the human body links to this disease?
  if (disease) {
    try {
      const diseaseData = await fetchDiseaseTargets(disease, { signal: inputs.signal });
      if (diseaseData) {
        results.diseaseTargets = {
          diseaseName: diseaseData.name,
          efoId: diseaseData.efoId,
          url: diseaseData.url,
          targetCount: diseaseData.targetCount,
          topTargets: diseaseData.topTargets,
        };
        results.ran.targets = true;
      }
    } catch (error) {
      results.skipped!.push(`Open Targets: ${error instanceof Error ? error.message.slice(0, 120) : "failed"}`);
    }
  }

  if (!probe.canDock && !inputs.skip?.disableDocking) results.skipped!.push(probe.installHint ?? "Docking tools (RDKit, Vina, Open Babel) are not installed.");
  if (!probe.canCheminfo) results.skipped!.push("RDKit is not installed, so detailed cheminformatics did not run.");

  const ranSteps = Object.entries(results.ran).filter(([, ran]) => ran).map(([key]) => key);
  const bestDock = results.compounds.flatMap((item) => item.docking ?? []).sort((a, b) => a.bestAffinity - b.bestAffinity)[0];
  const message =
    ranSteps.length === 0
      ? "No real-world simulations ran — see the notes under lab packs in Settings."
      : `Real-world simulations: ${ranSteps.join(", ")}.` +
        (bestDock ? ` Best docking: ${bestDock.bestAffinity} kcal/mol for ${foundCompounds[0].name} on ${bestDock.targetLabel}.` : "");
  return { message, labResults: results };
};

export const describeLabResults = (labResults: LabResults | null | undefined): string => {
  if (!labResults) return "Real-world simulations did not run.";
  const lines: string[] = [];
  for (const compound of labResults.compounds) {
    const parts: string[] = [`- ${compound.name}:`];
    if (compound.cheminfo) {
      const info = compound.cheminfo;
      parts.push(`QED ${info.qedDrugLikeness}, logP ${info.logP}, PSA ${info.polarSurfaceArea}.`);
      if (info.lipinskiBreaks.length) parts.push(`Breaks: ${info.lipinskiBreaks.join("; ")}.`);
      if (info.structuralAlerts.length) parts.push(`Alerts (PAINS/BRENK): ${info.structuralAlerts.map((alert) => alert.name).slice(0, 3).join("; ")}.`);
    }
    if (compound.chembl) {
      parts.push(`ChEMBL ${compound.chembl.chemblId}: ${compound.chembl.activityCount} measured bioactivities.`);
      const top = compound.chembl.topTargets.slice(0, 3).map((target) => `${target.target} ${target.measurement} ${target.value} ${target.units}`).join("; ");
      if (top) parts.push(`Measured: ${top}.`);
    }
    for (const dock of compound.docking ?? []) {
      parts.push(`AutoDock Vina: best affinity ${dock.bestAffinity} kcal/mol against ${dock.targetLabel}` + (dock.referenceAffinity !== undefined ? ` (reference ligand ${dock.referenceName}: ${dock.referenceAffinity} kcal/mol)` : "") + ".");
    }
    lines.push(parts.join(" "));
  }
  if (labResults.clinicalTrials) lines.push(`- ClinicalTrials.gov: ${labResults.clinicalTrials.totalCount} studies for ${labResults.clinicalTrials.queryTerms.join(" + ")}.`);
  if (labResults.diseaseTargets) {
    const top = labResults.diseaseTargets.topTargets.slice(0, 3).map((target) => target.symbol).join(", ");
    lines.push(`- Open Targets: ${labResults.diseaseTargets.targetCount} known targets for ${labResults.diseaseTargets.diseaseName}; top: ${top}.`);
  }
  return lines.length ? lines.join("\n") : "Real-world simulations ran but found nothing.";
};
