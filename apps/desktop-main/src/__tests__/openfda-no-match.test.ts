/**
 * openFDA's "nothing found" is an HTTP 404, not a failure.
 *
 * api.fda.gov answers a search with no matches with
 *   404 {"error":{"code":"NOT_FOUND","message":"No matches found!"}}
 * That is its documented empty result, and any uncommon compound gets it.
 * Before the second error-handling pass the fetcher returned null for it and
 * the agent said nothing; the pass made every non-2xx a reported failure, so a
 * successful drug run gained "openFDA: the service answered HTTP 404." in
 * skipped. These tests hold the no-match reply to "no record, nothing
 * reported" on all three openFDA requests (label, adverse events, total
 * count), and hold a successful drug run's skipped to the old code's value.
 * A 404 that is not NOT_FOUND is still a reported failure.
 *
 * Options are passed as `never`/variables so the suite compiles against older code.
 */
import { fetchOpenFda } from "../labs/external-data.js";
import { realLabTools, runLabAgent, type LabTools } from "../labs/agent.js";
import type { CompoundCheck } from "../compound-check.js";
import type { ParsedIdeaInput } from "../db.js";

type Failure = { source: string; kind: string; status?: number; message: string };
type Reply = { ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> };

const reply = (status: number, body: unknown): Reply => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const NO_MATCH = { error: { code: "NOT_FOUND", message: "No matches found!" } };
const noMatch = () => reply(404, NO_MATCH);

const isLabel = (url: string) => url.includes("api.fda.gov/drug/label.json");
const isReactionCount = (url: string) => url.includes("api.fda.gov/drug/event.json") && url.includes("count=");
const isTotal = (url: string) => url.includes("api.fda.gov/drug/event.json") && !url.includes("count=");

const callFda = async (fetchImpl: (url: string) => Promise<Reply>) => {
  const failures: Failure[] = [];
  const options = { fetchImpl, onFailure: (failure: Failure) => void failures.push(failure) };
  const result = await fetchOpenFda("examplinib", options as never);
  return { result, failures };
};

describe("openFDA no-match replies are no record, not a failure", () => {
  it("label and adverse events both NOT_FOUND: null, nothing reported", async () => {
    const { result, failures } = await callFda(async () => noMatch());
    expect(result).toBeNull();
    expect(failures).toEqual([]);
  });

  it("label NOT_FOUND, adverse events found: adverse kept, nothing reported", async () => {
    const { result, failures } = await callFda(async (url) =>
      isLabel(url)
        ? noMatch()
        : isReactionCount(url)
          ? reply(200, { results: [{ term: "NAUSEA", count: 3 }] })
          : reply(200, { meta: { results: { total: 7 } } })
    );
    expect(result).toEqual({
      label: undefined,
      adverse: { totalReports: 7, topReactions: [{ term: "NAUSEA", count: 3 }], queryUrl: "https://fis.fda.gov/extensions/FPD-QDE-FAERS/FPD-QDE-FAERS.html" },
    });
    expect(failures).toEqual([]);
  });

  it("label found, adverse events NOT_FOUND: label kept, nothing reported", async () => {
    const { result, failures } = await callFda(async (url) =>
      isLabel(url) ? reply(200, { results: [{ openfda: { brand_name: ["Examplix"], generic_name: ["examplinib"] } }] }) : noMatch()
    );
    expect((result as { label?: { brandName?: string } } | null)?.label?.brandName).toBe("Examplix");
    expect((result as { adverse?: unknown } | null)?.adverse).toBeUndefined();
    expect(failures).toEqual([]);
  });

  it("total count NOT_FOUND: total stays 0, nothing reported", async () => {
    const { result, failures } = await callFda(async (url) =>
      isLabel(url) ? noMatch() : isTotal(url) ? noMatch() : reply(200, { results: [{ term: "RASH", count: 1 }] })
    );
    expect((result as { adverse?: { totalReports: number } } | null)?.adverse?.totalReports).toBe(0);
    expect(failures).toEqual([]);
  });

  it("a 404 that is not openFDA's NOT_FOUND is still a reported failure", async () => {
    const { result, failures } = await callFda(async () => reply(404, { error: { code: "SOMETHING_ELSE" } }));
    expect(result).toBeNull();
    expect(failures).toEqual([
      { source: "openFDA", kind: "http", status: 404, message: "HTTP 404" },
      { source: "openFDA", kind: "http", status: 404, message: "HTTP 404" },
    ]);
  });
});

// ---------------------------------------------------------------- the agent

const idea: ParsedIdeaInput = {
  title: "A once-daily inhaled bronchodilator",
  summary: "A long-acting beta agonist for asthma.",
  constraints: [],
  assumptions: [],
  targetUsers: ["asthma patients"],
  environment: [],
  risks: [],
};

const compound: CompoundCheck = { name: "examplinib", found: true, smiles: "CCO", url: "https://pubchem.ncbi.nlm.nih.gov/compound/702" } as CompoundCheck;

const capabilities = {
  python: "/fake/python3",
  canCheminfo: false,
  canDock: false,
  canCircuit: false,
  canPhysics: false,
  canMath: false,
  canStats: false,
  canBusiness: false,
  canEngineering: false,
  canAlphaFold: false,
  canNgspice: false,
  canBoltz2: false,
  canRfdiffusion: false,
};

/** Every source the drug path reaches answers, and openFDA answers "no matches". */
const drugWorld = async (url: string): Promise<Reply> => {
  if (url.includes("api.fda.gov")) return noMatch();
  if (url.includes("chembl/api/data/molecule")) return reply(200, { molecules: [{ molecule_chembl_id: "CHEMBL1", pref_name: "EXAMPLINIB" }] });
  if (url.includes("chembl/api/data/activity")) return reply(200, { activities: [] });
  if (url.includes("clinicaltrials.gov")) return reply(200, { totalCount: 0, studies: [] });
  if (url.includes("opentargets")) return reply(200, { data: { search: { hits: [] } } });
  if (url.includes("uniprot")) return reply(200, { results: [] });
  if (url.includes("europepmc")) return reply(200, { hitCount: 0, resultList: { result: [] } });
  if (url.includes("crossref")) return reply(200, { message: { items: [] } });
  if (url.includes("arxiv")) return reply(200, "<feed></feed>");
  throw new Error(`unexpected request ${url}`);
};

const FETCHERS = [
  "fetchChemblBioactivity", "fetchClinicalTrials", "fetchDiseaseTargets", "fetchOpenFda", "fetchSecEdgar",
  "fetchGithubRepos", "fetchUniProtTarget", "fetchWorldBankIndicator", "fetchEuropePmc", "fetchScholarlyPapers",
] as const;

const fetchersOn = (fetchImpl: (url: string) => Promise<Reply>): Partial<LabTools> => {
  const tools: Record<string, unknown> = {};
  for (const name of FETCHERS) {
    const real = realLabTools[name] as (...args: unknown[]) => Promise<unknown>;
    const arity = name === "fetchWorldBankIndicator" ? 2 : 1;
    tools[name] = (...args: unknown[]) => real(...args.slice(0, arity), { ...((args[arity] as object | undefined) ?? {}), fetchImpl });
  }
  return tools as Partial<LabTools>;
};

describe("a successful drug run whose compound openFDA has never seen", () => {
  it("has the same skipped list as before the error-handling pass, with no openFDA note", async () => {
    const outcome = await runLabAgent({
      parsedIdea: idea,
      compoundChecks: [compound],
      client: { chat: async () => JSON.stringify({ domain: "drug", data: { disease: "asthma" } }) } as never,
      tools: { ...realLabTools, listTargets: () => [], probeLabs: async () => capabilities, ...fetchersOn(drugWorld) } as LabTools,
    });
    const labs = outcome.labResults!;
    expect(labs.domain).toBe("drug");
    expect(labs.fda).toEqual([]);
    // The exact value the code before 6864ea5 produced for this run.
    expect(labs.skipped).toEqual(["Docking tools (RDKit, Vina, Open Babel) are not installed."]);
  });
});
