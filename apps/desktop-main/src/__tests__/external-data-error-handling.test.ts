/**
 * Failure paths in the other public data sources (labs/external-data.ts).
 *
 * Same defect as biomed.ts: a bare `catch {}` in the shared `safe` helper, and
 * `if (!response.ok) return null`, made a network failure, an HTTP error and a
 * reply that was not JSON indistinguishable from "no results". The values each
 * fetcher returns are unchanged; the reason now reaches `onFailure`.
 *
 * Options are passed as a variable so the suite compiles against the old code.
 */
import {
  fetchEuropePmc,
  fetchGithubRepos,
  fetchOpenFda,
  fetchScholarlyPapers,
  fetchSecEdgar,
  fetchUniProtTarget,
  fetchWorldBankIndicator,
} from "../labs/external-data.js";

type Failure = { source: string; kind: "network" | "http" | "parse"; status?: number; message: string };
type Reply = { ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> };
type Options = { fetchImpl: (url: string) => Promise<Reply>; onFailure: (failure: Failure) => void };

const status = (code: number): Reply => ({ ok: false, status: code, json: async () => ({}), text: async () => "" });
const garbled = (): Reply => ({
  ok: true,
  status: 200,
  json: async () => JSON.parse("<html>rate limited</html>"),
  text: async () => {
    throw new SyntaxError("Unexpected token < in body");
  },
});
const netDown = async (): Promise<Reply> => {
  throw new TypeError("fetch failed");
};

/**
 * One row per request a fetcher makes, with what it returned before this
 * change when that request failed. `requests` is how many failure reports one
 * fully failed call should produce.
 */
const cases: { name: string; source: string; call: (options: Options) => Promise<unknown>; empty: unknown; requests: number }[] = [
  { name: "UniProt", source: "UniProt", call: (o) => fetchUniProtTarget("ADRB2", o as never), empty: null, requests: 1 },
  // openFDA makes its label and adverse-event requests side by side.
  { name: "openFDA", source: "openFDA", call: (o) => fetchOpenFda("aspirin", o as never), empty: null, requests: 2 },
  // CrossRef then arXiv; both failing leaves an empty list, as before.
  { name: "scholarly search", source: "", call: (o) => fetchScholarlyPapers("ion thruster", o as never), empty: [], requests: 2 },
  { name: "World Bank", source: "World Bank", call: (o) => fetchWorldBankIndicator("GBR", "SP.POP.TOTL", o as never), empty: null, requests: 1 },
  { name: "SEC EDGAR", source: "SEC EDGAR", call: (o) => fetchSecEdgar("ion thruster", o as never), empty: null, requests: 1 },
  { name: "GitHub", source: "GitHub", call: (o) => fetchGithubRepos("ion thruster", o as never), empty: null, requests: 1 },
  { name: "Europe PMC", source: "Europe PMC", call: (o) => fetchEuropePmc("asthma", o as never), empty: null, requests: 1 },
];

const run = async (row: (typeof cases)[number], fetchImpl: Options["fetchImpl"]) => {
  const failures: Failure[] = [];
  const options: Options = { fetchImpl, onFailure: (failure) => void failures.push(failure) };
  const result = await row.call(options);
  return { result, failures };
};

const sourcesFor = (row: (typeof cases)[number]) => (row.source ? Array(row.requests).fill(row.source) : ["CrossRef", "arXiv"]);

describe.each(cases)("$name", (row) => {
  it("reports a network failure and returns what it returned before", async () => {
    const { result, failures } = await run(row, netDown);
    expect(result).toEqual(row.empty);
    expect(failures.map((failure) => failure.source).sort()).toEqual(sourcesFor(row).sort());
    for (const failure of failures) expect(failure).toMatchObject({ kind: "network", message: "fetch failed" });
  });

  it("reports an HTTP error with its status", async () => {
    const { result, failures } = await run(row, async () => status(503));
    expect(result).toEqual(row.empty);
    expect(failures).toHaveLength(row.requests);
    for (const failure of failures) expect(failure).toMatchObject({ kind: "http", status: 503, message: "HTTP 503" });
  });

  it("reports a reply it could not read as a parse failure", async () => {
    const { result, failures } = await run(row, async () => garbled());
    expect(result).toEqual(row.empty);
    expect(failures).toHaveLength(row.requests);
    for (const failure of failures) expect(failure.kind).toBe("parse");
  });
});

describe("requests that never leave the machine", () => {
  it("does not report a World Bank code it refuses to send", async () => {
    const failures: Failure[] = [];
    const fetchImpl = jest.fn(netDown);
    const options = { fetchImpl, onFailure: (failure: Failure) => void failures.push(failure) };
    await expect(fetchWorldBankIndicator("12", "SP.POP.TOTL", options as never)).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(failures).toEqual([]);
  });
});

describe("successful replies", () => {
  it("reports nothing and returns the same UniProt record", async () => {
    const failures: Failure[] = [];
    const body = {
      results: [{ primaryAccession: "P07550", uniProtkbId: "ADRB2_HUMAN", proteinDescription: { recommendedName: { fullName: { value: "Beta-2 adrenergic receptor" } } } }],
    };
    const options = {
      fetchImpl: async (): Promise<Reply> => ({ ok: true, status: 200, json: async () => body, text: async () => "" }),
      onFailure: (failure: Failure) => void failures.push(failure),
    };
    const result = await fetchUniProtTarget("ADRB2", options as never);
    expect(result).toMatchObject({ accession: "P07550", id: "ADRB2_HUMAN", name: "Beta-2 adrenergic receptor" });
    expect(failures).toEqual([]);
  });

  it("reports a failed openFDA total-count request and leaves the count out, keeping the reactions", async () => {
    const failures: Failure[] = [];
    const reactions = { results: [{ term: "NAUSEA", count: 12 }] };
    const options = {
      fetchImpl: async (url: string): Promise<Reply> =>
        url.includes("/label.json")
          ? { ok: true, status: 200, json: async () => ({ results: [] }), text: async () => "" }
          : url.includes("count=")
            ? { ok: true, status: 200, json: async () => reactions, text: async () => "" }
            : status(504),
      onFailure: (failure: Failure) => void failures.push(failure),
    };
    const result = (await fetchOpenFda("aspirin", options as never)) as { adverse?: { totalReports?: number; topReactions: unknown[] } } | null;
    /*
     * Not 0. A 504 is not an answer, and a count of 0 would tell the explorer
     * the drug has no adverse-event reports at all. openFDA's own NOT_FOUND
     * reply still gives 0, because that is an answer; the test above covers it.
     */
    expect(result?.adverse?.totalReports).toBeUndefined();
    expect(result?.adverse).not.toHaveProperty("totalReports");
    // The reactions that did come back are kept, which is the point of
    // reporting this failure instead of throwing it.
    expect(result?.adverse?.topReactions).toEqual([{ term: "NAUSEA", count: 12 }]);
    expect(failures).toEqual([{ source: "openFDA", kind: "http", status: 504, message: "HTTP 504" }]);
  });

  it("keeps an openFDA label when only the adverse-event request fails, and says which one failed", async () => {
    const failures: Failure[] = [];
    const label = { results: [{ openfda: { brand_name: ["Bayer"], generic_name: ["aspirin"] } }] };
    const options = {
      fetchImpl: async (url: string): Promise<Reply> =>
        url.includes("/label.json") ? { ok: true, status: 200, json: async () => label, text: async () => "" } : status(500),
      onFailure: (failure: Failure) => void failures.push(failure),
    };
    const result = (await fetchOpenFda("aspirin", options as never)) as { label?: { brandName?: string }; adverse?: unknown } | null;
    expect(result?.label?.brandName).toBe("Bayer");
    expect(result?.adverse).toBeUndefined();
    expect(failures).toEqual([{ source: "openFDA", kind: "http", status: 500, message: "HTTP 500" }]);
  });
});
