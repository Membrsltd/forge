// Additional real-data APIs (no keys needed).
//
// - UniProt: protein data by name or gene symbol (SwissProt/UniProtKB).
// - openFDA (US FDA): approved-drug indications and adverse-event counts.
// - CrossRef: scholarly paper lookup by title.
// - arXiv: preprint search.
// - Open Library: real book data (useful for software, education and media ideas).
//
// Only short named terms leave the computer.

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> }>;

const defaultFetch: FetchLike = fetch as unknown as FetchLike;

const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn();
  } catch {
    return fallback;
  }
};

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
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal }
): Promise<UniProtTarget | null> => {
  const fetchImpl = options?.fetchImpl ?? defaultFetch;
  // Prefer reviewed (SwissProt) human entries; fall back to any.
  const url = `https://rest.uniprot.org/uniprotkb/search?query=${encodeURIComponent(query)}+AND+reviewed:true&format=json&size=1&fields=accession,id,protein_name,gene_names,organism_name,length`;
  return await safe(
    async () => {
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) return null;
      const body = (await response.json()) as { results?: Record<string, unknown>[] };
      const record = body.results?.[0];
      if (!record) return null;
      const accession = String(record.primaryAccession ?? "");
      if (!accession) return null;
      const name = String(((record.proteinDescription as any)?.recommendedName?.fullName?.value) ?? "");
      const gene = ((record.genes as any)?.[0]?.geneName?.value) as string | undefined;
      return {
        accession,
        id: String(record.uniProtkbId ?? accession),
        name: name.slice(0, 200),
        geneSymbol: gene,
        organism: ((record.organism as any)?.scientificName) as string | undefined,
        length: (record.sequence as any)?.length as number | undefined,
        url: `https://www.uniprot.org/uniprotkb/${accession}`,
      };
    },
    null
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
  totalReports: number;
  topReactions: { term: string; count: number }[];
  queryUrl: string;
};

export type OpenFdaSummary = {
  label?: OpenFdaLabel;
  adverse?: OpenFdaAdverseEvents;
};

export const fetchOpenFda = async (
  compoundName: string,
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal }
): Promise<OpenFdaSummary | null> => {
  const fetchImpl = options?.fetchImpl ?? defaultFetch;
  const name = compoundName.trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").slice(0, 60);
  if (!name) return null;
  const encoded = encodeURIComponent(name);

  const [label, adverse] = await Promise.all([
    safe(
      async () => {
        const url = `https://api.fda.gov/drug/label.json?search=openfda.generic_name:${encoded}&limit=1`;
        const response = await fetchImpl(url, { signal: options?.signal });
        if (!response.ok) return null;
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
      null
    ),
    safe(
      async () => {
        const url = `https://api.fda.gov/drug/event.json?search=patient.drug.openfda.generic_name:${encoded}&count=patient.reaction.reactionmeddrapt.exact&limit=10`;
        const response = await fetchImpl(url, { signal: options?.signal });
        if (!response.ok) return null;
        const body = (await response.json()) as { results?: { term: string; count: number }[]; meta?: { results?: { total?: number } } };
        const totalResponse = await fetchImpl(`https://api.fda.gov/drug/event.json?search=patient.drug.openfda.generic_name:${encoded}&limit=1`, { signal: options?.signal });
        const totalBody = totalResponse.ok ? ((await totalResponse.json()) as { meta?: { results?: { total?: number } } }) : undefined;
        const total = Number(totalBody?.meta?.results?.total ?? 0);
        const top = (body.results ?? []).map((row) => ({ term: String(row.term).slice(0, 80), count: Number(row.count) })).slice(0, 8);
        return { totalReports: total, topReactions: top, queryUrl: `https://fis.fda.gov/extensions/FPD-QDE-FAERS/FPD-QDE-FAERS.html` } as OpenFdaAdverseEvents;
      },
      null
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
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal; limit?: number }
): Promise<ScholarPaper[]> => {
  const fetchImpl = options?.fetchImpl ?? defaultFetch;
  const limit = Math.min(Math.max(options?.limit ?? 4, 1), 10);

  const crossref = await safe(
    async () => {
      const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${limit}&select=DOI,title,author,issued,container-title,is-referenced-by-count`;
      const response = await fetchImpl(url, { signal: options?.signal, headers: { "User-Agent": "FeasibilityAI (polite)" } });
      if (!response.ok) return [];
      const body = (await response.json()) as { message?: { items?: Record<string, unknown>[] } };
      return (body.message?.items ?? []).map((item) => {
        const authors = ((item.author as any[]) ?? [])
          .map((person) => [person?.given, person?.family].filter(Boolean).join(" "))
          .filter(Boolean)
          .slice(0, 3);
        const year = Number(((item.issued as any)?.["date-parts"]?.[0]?.[0]));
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
    [] as ScholarPaper[]
  );

  const arxiv = await safe(
    async () => {
      const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&max_results=${limit}&sortBy=relevance`;
      const response = await fetchImpl(url, { signal: options?.signal });
      if (!response.ok) return [];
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
    [] as ScholarPaper[]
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
