/**
 * Failure paths in the real-world lab agent (labs/agent.ts).
 *
 * 1. Data sources. Every public-database call in the agent sits in a
 *    try/catch that writes the reason to `labResults.skipped` -- but the
 *    fetchers never threw, because their own bare `catch {}` turned every
 *    failure into "no results". So a ChEMBL outage left no trace at all. The
 *    agent now passes `onFailure` and records the reason in `skipped`, the
 *    field the rest of the report already reads.
 * 2. The domain router. A reply that was not JSON, or a router call that
 *    failed outright, fell through a bare `catch {}` into "general" mode with
 *    nothing said. The reason is now recorded in `skipped` too.
 *
 * Neither changes a run whose sources answer and whose router reply parses:
 * the last test holds that.
 */
import { realLabTools, runLabAgent, type LabTools } from "../labs/agent.js";
import type { ParsedIdeaInput } from "../db.js";

const idea: ParsedIdeaInput = {
  title: "An inhaled beta agonist with a longer half life",
  summary: "A bronchodilator that needs dosing once a day.",
  constraints: [],
  assumptions: [],
  targetUsers: ["asthma patients"],
  environment: [],
  risks: [],
};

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

type Reply = { ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> };

/**
 * The real fetchers, each pointed at `fetchImpl` instead of the network, so
 * the failure travels through exactly the code a real outage would.
 */
const fetchersOn = (fetchImpl: (url: string) => Promise<Reply>): Partial<LabTools> => {
  const tools: Record<string, unknown> = {};
  for (const name of [
    "fetchChemblBioactivity", "fetchClinicalTrials", "fetchDiseaseTargets", "fetchOpenFda", "fetchSecEdgar",
    "fetchGithubRepos", "fetchUniProtTarget", "fetchWorldBankIndicator", "fetchEuropePmc", "fetchScholarlyPapers",
  ] as const) {
    const real = realLabTools[name] as (...args: unknown[]) => Promise<unknown>;
    const arity = name === "fetchWorldBankIndicator" ? 2 : 1;
    tools[name] = (...args: unknown[]) => {
      const options = { ...((args[arity] as object | undefined) ?? {}), fetchImpl };
      return real(...args.slice(0, arity), options);
    };
  }
  return tools as Partial<LabTools>;
};

const tools = (over: Partial<LabTools>): LabTools =>
  ({
    ...realLabTools,
    listTargets: () => [],
    probeLabs: async () => capabilities,
    ...over,
  }) as LabTools;

const run = async (reply: string | (() => Promise<string>), fetchImpl: (url: string) => Promise<Reply>, signal?: AbortSignal) => {
  const outcome = await runLabAgent({
    parsedIdea: idea,
    compoundChecks: null,
    client: { chat: async () => (typeof reply === "string" ? reply : reply()) } as never,
    tools: tools(fetchersOn(fetchImpl)),
    signal,
  });
  return outcome.labResults!;
};

const down = (code: number) => async (): Promise<Reply> => ({ ok: false, status: code, json: async () => ({}), text: async () => "" });
const empty = async (url: string): Promise<Reply> => {
  // A well-formed "nothing found" from every service the biology path reaches.
  const body = url.includes("crossref")
    ? { message: { items: [] } }
    : url.includes("europepmc")
      ? { hitCount: 0, resultList: { result: [] } }
      : url.includes("opentargets")
        ? { data: { search: { hits: [] } } }
        : { results: [] };
  /*
   * The text has to agree with the json: the lookups read the body once, and
   * only arXiv's is XML. Answering every service with "<feed></feed>" made the
   * JSON ones report a reply they could not read -- which is a real note, and
   * this test's claim is that everything answered.
   */
  const text = url.includes("arxiv") ? "<feed></feed>" : JSON.stringify(body);
  return { ok: true, status: 200, json: async () => body, text: async () => text };
};

const BIOLOGY = JSON.stringify({ domain: "biology", data: { disease: "asthma", protein_query: "ADRB2" } });
const BUSINESS = JSON.stringify({ domain: "business", data: { country_iso3: "GBR", competitors_search_term: "inhaler" } });

describe("data sources that fail", () => {
  it("records each failed source in skipped with the reason", async () => {
    const labs = await run(BIOLOGY, down(503));
    expect(labs.domain).toBe("biology");
    expect(labs.skipped).toEqual(
      expect.arrayContaining([
        "UniProt: the service answered HTTP 503.",
        "Open Targets: the service answered HTTP 503.",
        "Europe PMC: the service answered HTTP 503.",
        "CrossRef: the service answered HTTP 503.",
        "arXiv: the service answered HTTP 503.",
      ])
    );
  });

  it("records sources the agent calls outside any try block", async () => {
    // World Bank, SEC EDGAR and GitHub were never wrapped at all.
    const labs = await run(BUSINESS, async () => {
      throw new TypeError("fetch failed");
    });
    expect(labs.domain).toBe("business");
    expect(labs.skipped).toEqual(
      expect.arrayContaining([
        "World Bank: could not be reached (fetch failed).",
        "SEC EDGAR: could not be reached (fetch failed).",
        "GitHub: could not be reached (fetch failed).",
      ])
    );
  });

  it("records the same failure once, not once per request", async () => {
    // The World Bank is asked for two indicators; one outage is one note.
    const labs = await run(BUSINESS, down(500));
    expect(labs.skipped!.filter((note) => note.startsWith("World Bank:"))).toEqual(["World Bank: the service answered HTTP 500."]);
  });
});

describe("a domain router that fails", () => {
  it("records a reply with no JSON in it", async () => {
    const labs = await run("Sorry, I can't help with that.", empty);
    expect(labs.domain).toBe("general");
    expect(labs.skipped).toContain(
      "Domain routing failed (No JSON in reply), so only the general checks ran."
    );
  });

  it("records a router call that failed outright", async () => {
    const labs = await run(async () => {
      throw new Error("429 rate limited");
    }, empty);
    expect(labs.domain).toBe("general");
    expect(labs.skipped).toContain(
      "Domain routing failed (429 rate limited), so only the general checks ran."
    );
  });
});

describe("a run where everything answers", () => {
  it("adds nothing to skipped", async () => {
    const labs = await run(BIOLOGY, empty);
    expect(labs.domain).toBe("biology");
    expect(labs.skipped).toEqual([]);
  });
});
