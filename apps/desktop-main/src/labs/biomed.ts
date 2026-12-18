// Real biomedical data APIs. All three are free, public services operated by
// large research institutions:
//
// - ChEMBL (European Bioinformatics Institute): measured bioactivity for
//   compound/target pairs. If this compound has ever been tested against this
//   target in a lab, ChEMBL has the number.
// - ClinicalTrials.gov (US National Library of Medicine): the trial registry.
// - Open Targets (EMBL-EBI / GSK / Wellcome): target/disease associations.
//
// Only short, named terms are sent (compound name, target gene symbol, disease
// EFO id) - never the full idea.

import { guardedRequest, HttpStatusError, type OnSourceFailure } from "./source-failure.js";
import { labFetch } from "./lab-fetch.js";

type FetchLike = (url: string, init?: { signal?: AbortSignal; method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

/*
 * Read from the global when it is called, not captured at import. Tests swap
 * globalThis.fetch after this module is loaded -- "reads a real reply, through
 * whatever fetch is in place when it is called" -- and a captured reference
 * would hold the one that was there first.
 */


const unique = <T>(items: T[], key: (item: T) => string): T[] => {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(item);
    }
  }
  return out;
};

// ---------------------------------------------------------------- ChEMBL

export type ChemblBioactivity = {
  chemblId: string;
  compoundName: string;
  activityCount: number;
  topTargets: { target: string; measurement: string; value: number; units: string; chemblActivityId: string }[];
  url: string;
};

export const fetchChemblBioactivity = async (
  compoundName: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure }
): Promise<ChemblBioactivity | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const lookup = await guardedRequest(
    "ChEMBL",
    async () => {
      const response = await fetchImpl(
        `https://www.ebi.ac.uk/chembl/api/data/molecule/search.json?q=${encodeURIComponent(compoundName)}&limit=1`,
        { signal: options?.signal }
      );
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { molecules?: { molecule_chembl_id?: string; pref_name?: string }[] };
      return body.molecules?.[0] ?? null;
    },
    null,
    options
  );
  if (!lookup?.molecule_chembl_id) return null;
  const chemblId = String(lookup.molecule_chembl_id);
  const activities = await guardedRequest(
    "ChEMBL",
    async () => {
      // Pull a strong signal first: IC50 / Ki / EC50 measurements.
      const url = `https://www.ebi.ac.uk/chembl/api/data/activity.json?molecule_chembl_id=${chemblId}&standard_type__in=IC50,Ki,EC50,Kd&limit=25`;
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { activities?: Record<string, unknown>[] };
      return body.activities ?? [];
    },
    [] as Record<string, unknown>[],
    options
  );
  const topTargets = unique(
    activities
      .map((activity) => ({
        target: String(activity.target_pref_name ?? ""),
        measurement: String(activity.standard_type ?? ""),
        value: Number(activity.standard_value ?? NaN),
        units: String(activity.standard_units ?? ""),
        chemblActivityId: String(activity.activity_id ?? ""),
      }))
      .filter((activity) => activity.target && Number.isFinite(activity.value)),
    (activity) => `${activity.target}|${activity.measurement}`
  ).slice(0, 6);
  return {
    chemblId,
    compoundName: String(lookup.pref_name ?? compoundName),
    activityCount: activities.length,
    topTargets,
    url: `https://www.ebi.ac.uk/chembl/compound_report_card/${chemblId}/`,
  };
};

// ------------------------------------------------------- ClinicalTrials.gov

export type ClinicalTrial = {
  nctId: string;
  title: string;
  phase: string;
  status: string;
  conditions: string[];
  url: string;
};

export type ClinicalTrialsSummary = {
  totalCount: number;
  trials: ClinicalTrial[];
  queryUrl: string;
};

export const fetchClinicalTrials = async (
  terms: string[],
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure; limit?: number }
): Promise<ClinicalTrialsSummary | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const clean = terms.filter(Boolean).map((term) => term.trim()).filter((term) => term.length > 0 && term.length < 80);
  if (clean.length === 0) return null;
  const query = clean.map((term) => `"${term}"`).join(" AND ");
  const limit = Math.min(Math.max(options?.limit ?? 6, 1), 15);
  const url = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(query)}&pageSize=${limit}&countTotal=true&format=json`;
  return await guardedRequest(
    "ClinicalTrials.gov",
    async () => {
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as {
        totalCount?: number;
        studies?: { protocolSection?: Record<string, Record<string, unknown>> }[];
      };
      const trials = (body.studies ?? [])
        .map((study) => {
          const section = study.protocolSection ?? {};
          const id = section.identificationModule as Record<string, unknown> | undefined;
          const status = section.statusModule as Record<string, unknown> | undefined;
          const design = section.designModule as Record<string, unknown> | undefined;
          const conds = section.conditionsModule as { conditions?: unknown[] } | undefined;
          const nct = String(id?.nctId ?? "");
          if (!nct) return null;
          return {
            nctId: nct,
            title: String(id?.briefTitle ?? "").slice(0, 200),
            phase: (Array.isArray(design?.phases) ? design!.phases.join("/") : "") || "N/A",
            status: String(status?.overallStatus ?? "").replace(/_/g, " ") || "Unknown",
            conditions: (conds?.conditions ?? []).map(String).slice(0, 4),
            url: `https://clinicaltrials.gov/study/${nct}`,
          } as ClinicalTrial;
        })
        .filter((study): study is ClinicalTrial => study !== null);
      return {
        totalCount: Number(body.totalCount ?? trials.length),
        trials,
        queryUrl: `https://clinicaltrials.gov/search?term=${encodeURIComponent(query)}`,
      };
    },
    null,
    options
  );
};

// ------------------------------------------------------------- Open Targets

export type DiseaseTarget = {
  symbol: string;
  name: string;
  score: number;
};

export type DiseaseResolution = {
  efoId: string;
  name: string;
  topTargets: DiseaseTarget[];
  targetCount: number;
  url: string;
};

const OT_URL = "https://api.platform.opentargets.org/api/v4/graphql";

export const fetchDiseaseTargets = async (
  diseaseName: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure }
): Promise<DiseaseResolution | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const searchQuery = `query($q: String!){ search(queryString: $q, entityNames: ["disease"]) { hits { id name entity } } }`;
  const search = await guardedRequest(
    "Open Targets",
    async () => {
      const response = await fetchImpl(OT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: searchQuery, variables: { q: diseaseName } }),
        signal: options?.signal,
      });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { data?: { search?: { hits?: { id: string; name: string }[] } } };
      return body.data?.search?.hits?.[0] ?? null;
    },
    null,
    options
  );
  if (!search?.id) return null;
  const efoId = search.id;
  const targetsQuery = `query($id: String!){ disease(efoId: $id){ name associatedTargets(page:{index:0,size:8}){ count rows { target { approvedSymbol approvedName } score } } } }`;
  return await guardedRequest(
    "Open Targets",
    async () => {
      const response = await fetchImpl(OT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: targetsQuery, variables: { id: efoId } }),
        signal: options?.signal,
      });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as {
        data?: {
          disease?: {
            name?: string;
            associatedTargets?: {
              count?: number;
              rows?: { target?: { approvedSymbol?: string; approvedName?: string }; score?: number }[];
            };
          };
        };
      };
      const disease = body.data?.disease;
      if (!disease) return null;
      const rows = disease.associatedTargets?.rows ?? [];
      return {
        efoId,
        name: String(disease.name ?? search.name),
        topTargets: rows
          .map((row) => ({
            symbol: String(row.target?.approvedSymbol ?? ""),
            name: String(row.target?.approvedName ?? ""),
            score: Math.round(Number(row.score ?? 0) * 100) / 100,
          }))
          .filter((row) => row.symbol),
        targetCount: Number(disease.associatedTargets?.count ?? 0),
        url: `https://platform.opentargets.org/disease/${efoId}/associations`,
      };
    },
    null,
    options
  );
};
