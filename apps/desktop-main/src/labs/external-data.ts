// Additional real-data APIs (no keys needed).
//
// - UniProt: protein data by name or gene symbol (SwissProt/UniProtKB).
// - openFDA (US FDA): approved-drug indications and adverse-event counts.
// - CrossRef: scholarly paper lookup by title.
// - arXiv: preprint search.
// - Open Library: real book data (useful for software, education and media ideas).
//
// Only short named terms leave the computer.

import { guardedRequest, HttpStatusError, type OnSourceFailure } from "./source-failure.js";
import { labFetch } from "./lab-fetch.js";

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> }>;

/*
 * Read from the global when it is called, not captured at import. Tests swap
 * globalThis.fetch after this module is loaded -- "reads a real reply, through
 * whatever fetch is in place when it is called" -- and a captured reference
 * would hold the one that was there first.
 */


/** One row of a World Bank indicator series; null value means no figure that year. */
type WorldBankRow = { value?: unknown; date?: unknown; country?: { value?: unknown }; indicator?: { value?: unknown } } | null;
/** The fields of an EDGAR full-text search hit's _source that are read. */
type SecEdgarSource = { display_names?: unknown[]; ciks?: unknown[]; file_date?: unknown; root_forms?: unknown };

// -------------------------------------------------------- UniProt

export type UniProtTarget = {
  accession: string;
  id: string;
  name: string;
  geneSymbol?: string;
  organism?: string;
  length?: number;
  url: string;
};

export const fetchUniProtTarget = async (
  query: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure }
): Promise<UniProtTarget | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  // Prefer reviewed (SwissProt) human entries; fall back to any.
  const url = `https://rest.uniprot.org/uniprotkb/search?query=${encodeURIComponent(query)}+AND+reviewed:true&format=json&size=1&fields=accession,id,protein_name,gene_names,organism_name,length`;
  return await guardedRequest(
    "UniProt",
    async () => {
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { results?: Record<string, unknown>[] };
      const record = body.results?.[0];
      if (!record) return null;
      const accession = String(record.primaryAccession ?? "");
      if (!accession) return null;
      const name = String(((record.proteinDescription as { recommendedName?: { fullName?: { value?: unknown } } } | undefined)?.recommendedName?.fullName?.value) ?? "");
      const gene = ((record.genes as { geneName?: { value?: string } }[] | undefined)?.[0]?.geneName?.value);
      return {
        accession,
        id: String(record.uniProtkbId ?? accession),
        name: name.slice(0, 200),
        geneSymbol: gene,
        organism: ((record.organism as { scientificName?: string } | undefined)?.scientificName),
        length: (record.sequence as { length?: number } | undefined)?.length,
        url: `https://www.uniprot.org/uniprotkb/${accession}`,
      };
    },
    null,
    options
  );
};

// -------------------------------------------------------- openFDA

export type OpenFdaLabel = {
  brandName?: string;
  genericName?: string;
  indications?: string;
  warnings?: string;
  contraindications?: string;
  url: string;
};

export type OpenFdaAdverseEvents = {
  /*
   * Absent when the count could not be read. A failed count is not a count of
   * zero: reading it as 0 would tell the explorer the drug has no
   * adverse-event reports at all. explorer.ts already sets faersReports only
   * when this is defined, and the reaction counts beside it are still real.
   */
  totalReports?: number;
  topReactions: { term: string; count: number }[];
  queryUrl: string;
};

export type OpenFdaSummary = {
  label?: OpenFdaLabel;
  adverse?: OpenFdaAdverseEvents;
};

/**
 * openFDA's documented "nothing found": HTTP 404 with error.code NOT_FOUND
 * ("No matches found!"). Any compound openFDA has never seen gets it, so it is
 * no record, not a failure. Any other 404 is still a failure. A 404 body that
 * is not JSON is not the no-match reply, so it falls through to the caller,
 * which reports it as the HTTP 404 it is: nothing is lost.
 */
const isOpenFdaNoMatch = async (response: { status: number; json: () => Promise<unknown> }): Promise<boolean> => {
  if (response.status !== 404) return false;
  try {
    const body = (await response.json()) as { error?: { code?: unknown } } | null;
    return body?.error?.code === "NOT_FOUND";
  } catch {
    return false;
  }
};

export const fetchOpenFda = async (
  compoundName: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure }
): Promise<OpenFdaSummary | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const name = compoundName.trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").slice(0, 60);
  if (!name) return null;
  const encoded = encodeURIComponent(name);

  const [label, adverse] = await Promise.all([
    guardedRequest(
      "openFDA",
      async () => {
        const url = `https://api.fda.gov/drug/label.json?search=openfda.generic_name:${encoded}&limit=1`;
        const response = await fetchImpl(url, { signal: options?.signal });
        if (!response.ok) {
          if (await isOpenFdaNoMatch(response)) return null;
          throw new HttpStatusError(response.status);
        }
        const body = (await response.json()) as { results?: Record<string, unknown>[] };
        const record = body.results?.[0];
        if (!record) return null;
        const open = (record.openfda ?? {}) as Record<string, string[] | undefined>;
        const squash = (value: string[] | undefined) => (value && value[0] ? value[0].replace(/\s+/g, " ").trim().slice(0, 1500) : undefined);
        const brand = open.brand_name?.[0];
        const generic = open.generic_name?.[0];
        return {
          brandName: brand,
          genericName: generic,
          indications: squash(record.indications_and_usage as string[] | undefined),
          warnings: squash((record.warnings ?? record.boxed_warning) as string[] | undefined),
          contraindications: squash(record.contraindications as string[] | undefined),
          url: `https://www.accessdata.fda.gov/scripts/cder/daf/index.cfm?event=basicSearch.process&search_term=${encoded}`,
        } as OpenFdaLabel;
      },
      null,
      options
    ),
    guardedRequest(
      "openFDA",
      async () => {
        const url = `https://api.fda.gov/drug/event.json?search=patient.drug.openfda.generic_name:${encoded}&count=patient.reaction.reactionmeddrapt.exact&limit=10`;
        const response = await fetchImpl(url, { signal: options?.signal });
        if (!response.ok) {
          if (await isOpenFdaNoMatch(response)) return null;
          throw new HttpStatusError(response.status);
        }
        const body = (await response.json()) as { results?: { term: string; count: number }[]; meta?: { results?: { total?: number } } };
        const totalResponse = await fetchImpl(`https://api.fda.gov/drug/event.json?search=patient.drug.openfda.generic_name:${encoded}&limit=1`, { signal: options?.signal });
        /*
         * The reaction counts above are worth keeping when only the total
         * fails, so this one is reported rather than thrown. The two ways it
         * can come back without a number are not the same thing:
         *
         *   - openFDA answers NOT_FOUND when nothing matched. That is an
         *     answer, and the answer is none, so the count is 0.
         *   - any other failure means the count is unknown. It is left out
         *     rather than set to 0, because 0 would tell the explorer the drug
         *     has no adverse-event reports at all. explorer.ts sets
         *     faersReports only when this is defined.
         */
        const noMatch = !totalResponse.ok && (await isOpenFdaNoMatch(totalResponse));
        if (!totalResponse.ok && !noMatch && !options?.signal?.aborted) {
          options?.onFailure?.({ source: "openFDA", kind: "http", status: totalResponse.status, message: `HTTP ${totalResponse.status}` });
        }
        const totalBody = totalResponse.ok ? ((await totalResponse.json()) as { meta?: { results?: { total?: number } } }) : undefined;
        const readTotal = totalBody?.meta?.results?.total;
        const total =
          typeof readTotal === "number" && Number.isFinite(readTotal) ? readTotal : noMatch ? 0 : undefined;
        const top = (body.results ?? []).map((row) => ({ term: String(row.term).slice(0, 80), count: Number(row.count) })).slice(0, 8);
        return {
          ...(total === undefined ? {} : { totalReports: total }),
          topReactions: top,
          queryUrl: `https://fis.fda.gov/extensions/FPD-QDE-FAERS/FPD-QDE-FAERS.html`,
        } as OpenFdaAdverseEvents;
      },
      null,
      options
    ),
  ]);

  if (!label && !adverse) return null;
  return { label: label ?? undefined, adverse: adverse ?? undefined };
};

// -------------------------------------------------------- CrossRef + arXiv (scholarly)

export type ScholarPaper = {
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  url: string;
  citationCount?: number;
  source: "crossref" | "arxiv";
};

export const fetchScholarlyPapers = async (
  query: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure; limit?: number }
): Promise<ScholarPaper[]> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const limit = Math.min(Math.max(options?.limit ?? 4, 1), 10);

  const crossref = await guardedRequest(
    "CrossRef",
    async () => {
      const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${limit}&select=DOI,title,author,issued,container-title,is-referenced-by-count`;
      const response = await fetchImpl(url, { signal: options?.signal, headers: { "User-Agent": "Forge (polite)" } });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { message?: { items?: Record<string, unknown>[] } };
      return (body.message?.items ?? []).map((item) => {
        const authors = ((item.author as { given?: unknown; family?: unknown; name?: unknown }[] | undefined) ?? [])
          .map((person) => [person?.given, person?.family].filter(Boolean).join(" "))
          .filter(Boolean)
          .slice(0, 3);
        const year = Number(((item.issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"]?.[0]?.[0]));
        return {
          title: String(((item.title as string[]) ?? [])[0] ?? "").slice(0, 240),
          authors,
          year: Number.isFinite(year) ? year : undefined,
          venue: String(((item["container-title"] as string[]) ?? [])[0] ?? "").slice(0, 120) || undefined,
          doi: item.DOI as string | undefined,
          url: item.DOI ? `https://doi.org/${item.DOI}` : "",
          citationCount: Number(item["is-referenced-by-count"] ?? 0) || undefined,
          source: "crossref" as const,
        };
      }).filter((paper) => paper.title);
    },
    [] as ScholarPaper[],
    options
  );

  const arxiv = await guardedRequest(
    "arXiv",
    async () => {
      const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${limit}&sortBy=relevance`;
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const text = await response.text();
      // arXiv returns Atom XML; a light regex is fine for the small subset we need.
      const entries = text.split("<entry>").slice(1);
      const papers: ScholarPaper[] = [];
      for (const entry of entries.slice(0, limit)) {
        const title = (/<title>([\s\S]*?)<\/title>/.exec(entry)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
        const id = (/<id>([\s\S]*?)<\/id>/.exec(entry)?.[1] ?? "").trim();
        const pub = (/<published>([\s\S]*?)<\/published>/.exec(entry)?.[1] ?? "").slice(0, 4);
        const authorNames = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].slice(0, 3).map((m) => m[1].trim());
        if (title && id) papers.push({ title, authors: authorNames, year: Number(pub) || undefined, url: id, source: "arxiv" });
      }
      return papers;
    },
    [] as ScholarPaper[],
    options
  );

  // Interleave CrossRef and arXiv so neither dominates
  const combined: ScholarPaper[] = [];
  for (let i = 0; i < Math.max(crossref.length, arxiv.length); i += 1) {
    if (i < crossref.length) combined.push(crossref[i]);
    if (i < arxiv.length) combined.push(arxiv[i]);
    if (combined.length >= limit * 2) break;
  }
  return combined;
};


// -------------------------------------------------------- World Bank

export type WorldBankIndicator = {
  country: string;
  indicatorId: string;
  indicatorName: string;
  year: number;
  value: number;
  url: string;
};

export const fetchWorldBankIndicator = async (
  countryIso3: string,
  indicatorId: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure }
): Promise<WorldBankIndicator | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const country = countryIso3.trim().toUpperCase().slice(0, 3);
  const indicator = indicatorId.trim().toUpperCase().slice(0, 30);
  if (!/^[A-Z]{2,3}$/.test(country) || !/^[A-Z0-9.]+$/.test(indicator)) return null;
  const url = `https://api.worldbank.org/v2/country/${country}/indicator/${indicator}?format=json&per_page=5`;
  return await guardedRequest(
    "World Bank",
    async () => {
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as unknown;
      if (!Array.isArray(body) || body.length < 2 || !Array.isArray(body[1])) return null;
      // Latest non-null value
      for (const row of (body[1] as WorldBankRow[])) {
        if (row?.value != null) {
          return {
            country: String(row.country?.value ?? country),
            indicatorId: indicator,
            indicatorName: String(row.indicator?.value ?? indicator),
            year: Number(row.date),
            value: Number(row.value),
            url: `https://data.worldbank.org/indicator/${indicator}?locations=${country}`,
          };
        }
      }
      return null;
    },
    null,
    options
  );
};

// -------------------------------------------------------- SEC EDGAR full-text search

export type SecEdgarHit = {
  companyName: string;
  cik?: string;
  form: string;
  fileDate: string;
  url: string;
};

export type SecEdgarSummary = {
  totalMatches: number;
  hits: SecEdgarHit[];
  queryUrl: string;
};

export const fetchSecEdgar = async (
  query: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure; limit?: number }
): Promise<SecEdgarSummary | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const quoted = `"${query.trim().replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 60)}"`;
  const limit = Math.min(Math.max(options?.limit ?? 6, 1), 15);
  const url = `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(quoted)}`;
  return await guardedRequest(
    "SEC EDGAR",
    async () => {
      const response = await fetchImpl(url, {
        signal: options?.signal,
        // SEC requires a descriptive, non-identifying User-Agent for programmatic use.
        headers: { "User-Agent": "Forge research tool" },
      });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { hits?: { total?: { value?: number }; hits?: { _source?: Record<string, unknown>; _id?: string }[] } };
      const rawHits = body.hits?.hits ?? [];
      const seenCompany = new Set<string>();
      const hits: SecEdgarHit[] = [];
      for (const hit of rawHits) {
        const source = (hit._source ?? {}) as SecEdgarSource;
        const companyName = String((source.display_names ?? ["?"])[0]).slice(0, 120);
        if (seenCompany.has(companyName)) continue;
        seenCompany.add(companyName);
        const cik = source.ciks ? String(source.ciks[0]) : undefined;
        const fileDate = String(source.file_date ?? "");
        const forms: string[] = Array.isArray(source.root_forms) ? source.root_forms : [];
        const [accessionAndFile] = String(hit._id ?? "").split(":");
        const accession = accessionAndFile?.replace(/-/g, "") ?? "";
        const url =
          cik && accession
            ? `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=&dateb=&owner=include&count=40`
            : `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(quoted)}`;
        hits.push({ companyName, cik, form: forms[0] ?? "", fileDate, url });
        if (hits.length >= limit) break;
      }
      return { totalMatches: Number(body.hits?.total?.value ?? 0), hits, queryUrl: `https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(quoted)}` };
    },
    null,
    options
  );
};

// -------------------------------------------------------- GitHub repositories

export type GithubRepo = {
  fullName: string;
  description?: string;
  stars: number;
  language?: string;
  url: string;
};

export const fetchGithubRepos = async (
  query: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure; limit?: number }
): Promise<{ total: number; repos: GithubRepo[] } | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const limit = Math.min(Math.max(options?.limit ?? 5, 1), 15);
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&per_page=${limit}`;
  return await guardedRequest(
    "GitHub",
    async () => {
      const response = await fetchImpl(url, { signal: options?.signal, headers: { Accept: "application/vnd.github+json", "User-Agent": "Forge research tool" } });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { total_count?: number; items?: Record<string, unknown>[] };
      const repos: GithubRepo[] = (body.items ?? []).map((item) => ({
        fullName: String(item.full_name),
        description: item.description ? String(item.description).slice(0, 200) : undefined,
        stars: Number(item.stargazers_count ?? 0),
        language: item.language ? String(item.language) : undefined,
        url: String(item.html_url ?? ""),
      }));
      return { total: Number(body.total_count ?? 0), repos };
    },
    null,
    options
  );
};

// -------------------------------------------------------- EuropePMC (patents + papers + grants)

export type EuropePmcHit = {
  title: string;
  type: string;
  author?: string;
  year?: number;
  venue?: string;
  url: string;
};

export const fetchEuropePmc = async (
  query: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; onFailure?: OnSourceFailure; limit?: number }
): Promise<{ total: number; hits: EuropePmcHit[] } | null> => {
  const fetchImpl = labFetch(options?.fetchImpl);
  const limit = Math.min(Math.max(options?.limit ?? 5, 1), 15);
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(query)}&resultType=lite&pageSize=${limit}&format=json`;
  return await guardedRequest(
    "Europe PMC",
    async () => {
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) throw new HttpStatusError(response.status);
      const body = (await response.json()) as { hitCount?: number; resultList?: { result?: Record<string, unknown>[] } };
      const hits: EuropePmcHit[] = ((body.resultList?.result) ?? []).map((item) => {
        const pmid = item.pmid as string | undefined;
        const doi = item.doi as string | undefined;
        const id = item.id as string | undefined;
        const src = item.source as string | undefined;
        return {
          title: String(item.title ?? "").slice(0, 240),
          type: String(item.pubType ?? "paper"),
          author: String(item.authorString ?? "").slice(0, 160) || undefined,
          year: Number(item.pubYear) || undefined,
          venue: String(item.journalTitle ?? "").slice(0, 100) || undefined,
          url: doi ? `https://doi.org/${doi}` : pmid ? `https://europepmc.org/abstract/med/${pmid}` : src && id ? `https://europepmc.org/abstract/${src.toLowerCase()}/${id}` : "",
        };
      }).filter((hit) => hit.title);
      return { total: Number(body.hitCount ?? 0), hits };
    },
    null,
    options
  );
};