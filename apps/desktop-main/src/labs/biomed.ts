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
import { LAB_HEAVY_LOOKUP_TIMEOUT_MS, labFetch } from "./lab-fetch.js";
import { isFresh } from "./chembl-cache.js";
import type { ChemblCache } from "./chembl-cache.js";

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

/** Where a ChEMBL answer came from, so a panel never passes a saved one off as live. */
export type ChemblOrigin =
  | { origin: "live" }
  | {
      origin: "saved";
      /** ISO-8601 time the copy was written. */
      savedAt: string;
      /** True when ChEMBL was asked and did not answer, so this is a fallback. */
      stale: boolean;
    };

/** What every ChEMBL lookup that can fall back to a saved copy accepts. */
export type ChemblLookupOptions = {
  signal?: AbortSignal;
  onFailure?: OnSourceFailure;
  /** Where saved copies live. Without one every lookup is live and nothing is kept. */
  cache?: ChemblCache;
  /** Told, once per lookup, whether the answer is live or a saved copy. */
  onOrigin?: (what: string, origin: ChemblOrigin) => void;
  now?: () => number;
  /** Wait before the single retry. Tests set it to nought. */
  retryDelayMs?: number;
};

/**
 * Slow, not absent. A timeout, a reset connection, a 429 or a 5xx may well
 * answer a moment later; a 404 or a reply that is not JSON will not.
 */
const isTransient = (error: unknown): boolean => {
  if (error instanceof HttpStatusError) return error.status === 429 || error.status >= 500;
  if (error instanceof SyntaxError) return false;
  return true;
};

/**
 * One more try, once, for a failure that might be passing.
 *
 * Once and not a loop: ChEMBL's slow days are long, and hammering a free
 * public service that is already struggling makes it worse for everybody. A
 * request somebody cancelled is never retried.
 */
const retrying = async <T>(
  attempt: () => Promise<T>,
  options: { signal?: AbortSignal; retryDelayMs?: number } = {}
): Promise<T> => {
  try {
    return await attempt();
  } catch (error) {
    if (options.signal?.aborted || !isTransient(error)) throw error;
    const wait = options.retryDelayMs ?? 1500;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (options.signal?.aborted) throw error;
    return attempt();
  }
};

/**
 * Ask for a saved copy first, then ChEMBL, then a stale copy.
 *
 * A copy under a week old is used without asking at all. Otherwise ChEMBL is
 * asked, and a good answer replaces the copy. If it cannot be reached, an older
 * copy is better than nothing and is reported as exactly that.
 *
 * An empty live answer is returned as it is and never saved: it means ChEMBL
 * has nothing for this, and writing it over a real copy would lose the copy to
 * a service having a bad moment.
 */
const withSavedCopy = async <T>(args: {
  key: string;
  what: string;
  options: ChemblLookupOptions;
  empty: T;
  isEmpty: (value: T) => boolean;
  load: () => Promise<{ value: T; failed: boolean }>;
}): Promise<T> => {
  const { key, what, options } = args;
  const saved = options.cache?.read<T>(key) ?? null;
  if (saved && isFresh(saved, options.now?.() ?? Date.now())) {
    options.onOrigin?.(what, { origin: "saved", savedAt: saved.savedAt, stale: false });
    return saved.value;
  }
  const { value, failed } = await args.load();
  if (!failed) {
    if (!args.isEmpty(value)) options.cache?.write(key, value);
    options.onOrigin?.(what, { origin: "live" });
    return value;
  }
  if (saved) {
    options.onOrigin?.(what, { origin: "saved", savedAt: saved.savedAt, stale: true });
    return saved.value;
  }
  return args.empty;
};

const CHEMBL_TARGET_TIMEOUT_MS = 30_000;
const CHEMBL_CANDIDATES_TIMEOUT_MS = 45_000;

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

/**
 * A molecule that has actually been measured against a target.
 *
 * Every field here was recorded in a laboratory and published; none of it is
 * predicted. `paper` is what makes it checkable: the reader can go and read
 * the measurement rather than take the app's word for it.
 */
export type ChemblCandidate = {
  chemblId: string;
  smiles: string;
  /** The measurement, in nanomolar, as the assay reported it. */
  potencyNm: number;
  measurement: string;
  /** -log10 of the molar potency. 9 is 1 nM; 7 is 100 nM. */
  pchembl: number;
  /** Activity per heavy atom. Above about 0.3 is worth carrying forward. */
  ligandEfficiency: number | null;
  assay: string;
  paper: { journal: string; year: number | null; chemblId: string };
  url: string;
};

/**
 * Resolve a gene symbol to the ChEMBL target that bioactivity is filed under.
 *
 * Only single-protein human targets, because those are the ones whose
 * measurements are filed against the protein itself rather than against a
 * complex, a cell line or a whole organism.
 */
export const fetchChemblTarget = async (
  geneSymbol: string,
  options?: ChemblLookupOptions & { fetchImpl?: FetchLike }
): Promise<{ targetChemblId: string; name: string; url: string } | null> => {
  const fetchImpl = labFetch(options?.fetchImpl, { timeoutMs: CHEMBL_TARGET_TIMEOUT_MS });
  return withSavedCopy<{ targetChemblId: string; name: string; url: string } | null>({
    key: `target:${geneSymbol.trim().toUpperCase()}`,
    what: "the target",
    options: options ?? {},
    empty: null,
    isEmpty: (value) => value === null,
    load: async () => {
      let failed = false;
      const value = await guardedRequest(
        "ChEMBL",
        () =>
          retrying(async () => {
            const url =
              `https://www.ebi.ac.uk/chembl/api/data/target/search.json?q=${encodeURIComponent(geneSymbol)}` +
              `&target_type=SINGLE%20PROTEIN&organism=Homo%20sapiens&limit=1`;
            const response = await fetchImpl(url, { signal: options?.signal });
            if (!response.ok) throw new HttpStatusError(response.status);
            const body = (await response.json()) as {
              targets?: { target_chembl_id?: string; pref_name?: string }[];
            };
            const hit = body.targets?.[0];
            if (!hit?.target_chembl_id) return null;
            const id = String(hit.target_chembl_id);
            return {
              targetChemblId: id,
              name: String(hit.pref_name ?? geneSymbol),
              url: `https://www.ebi.ac.uk/chembl/target_report_card/${id}/`,
            };
          }, options),
        null,
        {
          signal: options?.signal,
          onFailure: (failure) => {
            failed = true;
            options?.onFailure?.(failure);
          },
        }
      );
      return { value, failed };
    },
  });
};

/**
 * Molecules measured against a target at or above a potency bar.
 *
 * This is the direction a search needs and `fetchChemblBioactivity` cannot go:
 * that one answers "what is known about this compound", which requires already
 * having a compound. This asks "what has ever worked on this target", which is
 * where a candidate comes from.
 *
 * Asking the API to sort by potency matters. Without it the page returned is
 * whichever rows happen to come first, so a bar of 100 nM comes back filled
 * with 100 nM compounds while nanomolar ones sit unseen further down.
 */
export const fetchChemblCandidates = async (
  targetChemblId: string,
  options?: ChemblLookupOptions & {
    /** Potency bar as pChEMBL. 7 is 100 nM, 8 is 10 nM, 9 is 1 nM. */
    minPchembl?: number;
    limit?: number;
    fetchImpl?: FetchLike;
  }
): Promise<ChemblCandidate[]> => {
  const fetchImpl = labFetch(options?.fetchImpl, { timeoutMs: CHEMBL_CANDIDATES_TIMEOUT_MS });
  const minPchembl = options?.minPchembl ?? 7;
  const wanted = Math.min(Math.max(options?.limit ?? 25, 1), 300);
  /*
   * Ask for more rows than molecules wanted. ChEMBL files one row per
   * measurement, not per molecule, and the same compound is commonly measured
   * several times, so a limit of six returned three distinct molecules and a
   * caller asking for six seeds quietly got half of them. Over-fetching and
   * then taking the first `wanted` distinct ones gives the count asked for.
   */
  const limit = Math.min(wanted * 4, 1000);
  return withSavedCopy<ChemblCandidate[]>({
    key: `candidates:${targetChemblId}:${minPchembl}:${wanted}`,
    what: "the measured inhibitors",
    options: options ?? {},
    empty: [],
    isEmpty: (value) => value.length === 0,
    load: async () => {
      let failed = false;
      const rows = await guardedRequest(
        "ChEMBL",
        () =>
          retrying(async () => {
            const url =
              `https://www.ebi.ac.uk/chembl/api/data/activity.json?target_chembl_id=${encodeURIComponent(targetChemblId)}` +
              `&standard_type__in=IC50,Ki,Kd&pchembl_value__gte=${minPchembl}` +
              `&order_by=-pchembl_value&limit=${limit}`;
            const response = await fetchImpl(url, { signal: options?.signal });
            if (!response.ok) throw new HttpStatusError(response.status);
            const body = (await response.json()) as { activities?: Record<string, unknown>[] };
            return body.activities ?? [];
          }, options),
        [] as Record<string, unknown>[],
        {
          signal: options?.signal,
          onFailure: (failure) => {
            failed = true;
            options?.onFailure?.(failure);
          },
        }
      );

    const candidates = rows
      /*
       * Rows flagged by ChEMBL's own curators go first, before anything is read
       * off them. A transcription error of three orders of magnitude is exactly
       * the kind of number that would otherwise look like a breakthrough.
       */
      .filter((row) => !row.data_validity_comment)
      .map((row) => {
        const efficiency = row.ligand_efficiency as { le?: unknown } | null | undefined;
        const le = Number(efficiency?.le ?? NaN);
        const year = Number(row.document_year ?? NaN);
        return {
          chemblId: String(row.molecule_chembl_id ?? ""),
          smiles: String(row.canonical_smiles ?? ""),
          potencyNm: Number(row.standard_value ?? NaN),
          measurement: String(row.standard_type ?? ""),
          pchembl: Number(row.pchembl_value ?? NaN),
          ligandEfficiency: Number.isFinite(le) ? le : null,
          assay: String(row.assay_description ?? ""),
          paper: {
            journal: String(row.document_journal ?? ""),
            year: Number.isFinite(year) ? year : null,
            chemblId: String(row.document_chembl_id ?? ""),
          },
          url: `https://www.ebi.ac.uk/chembl/compound_report_card/${String(row.molecule_chembl_id ?? "")}/`,
        };
      })
      /*
       * A row without a structure is no use to a search: nothing downstream can
       * compute a property from it or draw it, so it would occupy a slot while
       * being unmeasurable.
       */
      .filter((c) => c.chemblId && c.smiles && Number.isFinite(c.potencyNm) && Number.isFinite(c.pchembl));

      return { value: unique(candidates, (c) => c.chemblId).slice(0, wanted), failed };
    },
  });
};

/**
 * What a molecule does to a target it is NOT meant to hit.
 *
 * A potency figure on its own says how hard a molecule hits what it aims at,
 * and nothing about what else it hits. For some targets that is the whole
 * safety question: a COX-2 inhibitor that is equally happy on COX-1 is an
 * ordinary NSAID with none of the advantage, and selectivity in this family is
 * what the withdrawal of rofecoxib was argued over.
 *
 * Returns null when nobody has published the measurement. That is a different
 * answer from "it is selective", and the caller must not round it to one: the
 * most potent COX-2 inhibitors in ChEMBL have no COX-1 figure at all, so a
 * search that treats silence as safety would promote exactly those.
 */
export const fetchChemblPotencyAgainst = async (
  moleculeChemblId: string,
  targetChemblId: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure }
): Promise<{ potencyNm: number; measurement: string; paper: { journal: string; year: number | null } } | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  return guardedRequest(
    "ChEMBL",
    async () => {
      const url =
        `https://www.ebi.ac.uk/chembl/api/data/activity.json?molecule_chembl_id=${encodeURIComponent(moleculeChemblId)}` +
        `&target_chembl_id=${encodeURIComponent(targetChemblId)}&standard_type__in=IC50,Ki,Kd&limit=10`;
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { activities?: Record<string, unknown>[] };
      const rows = (body.activities ?? []).filter((row) => !row.data_validity_comment);
      /*
       * The least favourable published figure, not the average and not the
       * first. A molecule with one weak and one strong measurement against an
       * anti-target has been shown to hit it strongly at least once, and that
       * is the number a safety question turns on.
       */
      let worst: { potencyNm: number; measurement: string; paper: { journal: string; year: number | null } } | null =
        null;
      for (const row of rows) {
        const value = Number(row.standard_value ?? NaN);
        if (!Number.isFinite(value) || String(row.standard_units ?? "") !== "nM") continue;
        if (worst === null || value < worst.potencyNm) {
          const year = Number(row.document_year ?? NaN);
          worst = {
            potencyNm: value,
            measurement: String(row.standard_type ?? ""),
            paper: { journal: String(row.document_journal ?? ""), year: Number.isFinite(year) ? year : null },
          };
        }
      }
      return worst;
    },
    null,
    options
  );
};

/**
 * Whether a structure is already known, and what it is if so.
 *
 * The question a generated molecule has to answer before anything else. A
 * structure assembled from fragments is either one somebody has already made,
 * in which case there may be a measurement for it and the generator has just
 * rediscovered real chemistry, or it is matter nobody has tested and must be
 * described that way and never ranked as though it worked.
 *
 * Uses ChEMBL's flexmatch, which compares structures rather than strings, so
 * the same molecule written a different way is still recognised. A regioisomer
 * is a different molecule and is correctly not a match — which is why novelty
 * cannot be judged from a fingerprint, where a positional swap can score 1.00.
 */
export const fetchChemblByStructure = async (
  smiles: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure; retryDelayMs?: number }
): Promise<{ chemblId: string; maxPhase: number | null; url: string } | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  return guardedRequest(
    "ChEMBL",
    () =>
      retrying(async () => {
      const url =
        `https://www.ebi.ac.uk/chembl/api/data/molecule.json` +
        `?molecule_structures__canonical_smiles__flexmatch=${encodeURIComponent(smiles)}&limit=1`;
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as {
        molecules?: { molecule_chembl_id?: string; max_phase?: unknown }[];
      };
      const hit = body.molecules?.[0];
      if (!hit?.molecule_chembl_id) return null;
      const id = String(hit.molecule_chembl_id);
      const phase = Number(hit.max_phase);
      return {
        chemblId: id,
        maxPhase: Number.isFinite(phase) ? phase : null,
        url: `https://www.ebi.ac.uk/chembl/compound_report_card/${id}/`,
      };
      }, options),
    null,
    options
  );
};

/**
 * Measured molecules for a target across a wide potency span.
 *
 * Not the same question as fetchChemblCandidates, which asks for the potent
 * ones because those are what a search should try. This asks for weak ones
 * too, because it exists to measure how well a ranking measure works, and a
 * measure can only be judged where there is something to rank. Over potent
 * molecules alone the same correlation scored 0.14 against 0.42 across a wide
 * span — the narrowness of the set, not the measure.
 *
 * Pulled in bands rather than one query, since ordering by potency and taking
 * the first hundred returns a hundred potent molecules and nothing else.
 */
export const fetchChemblPotencySpread = async (
  targetChemblId: string,
  options?: ChemblLookupOptions & { perBand?: number; fetchImpl?: FetchLike }
): Promise<{ smiles: string; pchembl: number }[]> => {
  const fetchImpl = labFetch(options?.fetchImpl, { timeoutMs: LAB_HEAVY_LOOKUP_TIMEOUT_MS });
  /*
   * Up to 300 a band, from 100. The service serves 1000 rows in about twenty
   * seconds, and more measurements narrow the intervals the model can honestly
   * offer: at 105 molecules the 90% interval was 2.4 log units wide, which is
   * a factor of 260 either side and barely an answer at all.
   */
  const perBand = Math.min(Math.max(options?.perBand ?? 150, 10), 300);
  const bands: [number, number][] = [
    [4, 6],
    [6, 8],
    [8, 11],
  ];
  return withSavedCopy<{ smiles: string; pchembl: number }[]>({
    key: `spread:${targetChemblId}:${perBand}`,
    what: "the measured potency range",
    options: options ?? {},
    empty: [],
    isEmpty: (value) => value.length === 0,
    load: async () => {
      let failed = false;
      /*
       * The three bands together, not one after another. They are independent
       * questions, and run in turn a slow day made them cost the sum: the
       * three took 56, 56 and 114 seconds. Together the cost is the slowest.
       */
      const perBandRows = await Promise.all(
        bands.map(([low, high]) =>
          guardedRequest(
            "ChEMBL",
            () =>
              retrying(async () => {
                const url =
                  `https://www.ebi.ac.uk/chembl/api/data/activity.json?target_chembl_id=${encodeURIComponent(targetChemblId)}` +
                  `&standard_type=IC50&standard_units=nM&pchembl_value__gte=${low}&pchembl_value__lte=${high}` +
                  `&order_by=-pchembl_value&limit=${perBand}`;
                const response = await fetchImpl(url, { signal: options?.signal });
                if (!response.ok) throw new HttpStatusError(response.status);
                const body = (await response.json()) as { activities?: Record<string, unknown>[] };
                return body.activities ?? [];
              }, options),
            [] as Record<string, unknown>[],
            {
              signal: options?.signal,
              onFailure: (failure) => {
                failed = true;
                options?.onFailure?.(failure);
              },
            }
          )
        )
      );
      /*
       * All or nothing. The point of this sample is its spread, weak to potent;
       * if one band is missing the rest lean toward one end, and a model or a
       * benchmark fitted to that would look fine and mean less than it says.
       * A saved copy, or no model, is the honest alternative.
       */
      if (failed) return { value: [], failed: true };
      const seen = new Set<string>();
      const out: { smiles: string; pchembl: number }[] = [];
      for (const rows of perBandRows) {
        for (const row of rows) {
          if (row.data_validity_comment) continue;
          const smiles = String(row.canonical_smiles ?? "");
          const pchembl = Number(row.pchembl_value ?? NaN);
          if (!smiles || !Number.isFinite(pchembl) || seen.has(smiles)) continue;
          seen.add(smiles);
          out.push({ smiles, pchembl });
        }
      }
      return { value: out, failed: false };
    },
  });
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
