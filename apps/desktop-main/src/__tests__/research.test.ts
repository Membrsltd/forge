import { researchOnline, tidyQueries } from "../research.js";
import { isRelevant } from "../research-browser.js";

const respond = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body });

const fakeFetch = (calls: string[], options: { tavilyStatus?: number } = {}) =>
  (async (url: string, init?: { body?: string; headers?: Record<string, string> }) => {
    calls.push(`${url} ${init?.body ?? ""} ${init?.headers?.Authorization ?? ""}`);
    if (url.includes("wikipedia"))
      return respond({ query: { search: [{ pageid: 7, title: "Tire-pressure monitoring system", snippet: 'A <span class="x">tire</span> monitor' }] } });
    if (url.includes("crossref"))
      return respond({
        message: {
          items: [
            { title: ["Low-power bicycle tyre pressure sensing"], DOI: "10.1/abc", "container-title": ["Sensors"], published: { "date-parts": [[2021]] } },
            { title: ["Unrelated cooking study"], DOI: "10.1/zzz" },
          ],
        },
      });
    if (url.includes("tavily")) {
      if (options.tavilyStatus) return respond({}, false, options.tavilyStatus);
      return respond({ results: [{ title: "Valve cap sensor shop", url: "https://shop.example/cap", content: "On sale now", score: 0.91 }] });
    }
    throw new Error("unexpected " + url);
  }) as unknown as typeof fetch;

describe("online research", () => {
  it("does nothing when switched off", async () => {
    const calls: string[] = [];
    const result = await researchOnline({ queries: ["bicycle tyre pressure sensor"], mode: "off", fetchImpl: fakeFetch(calls) });
    expect(result.hits).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("basic mode uses only free sources and drops unrelated papers", async () => {
    const calls: string[] = [];
    const result = await researchOnline({
      queries: ["bicycle tyre pressure sensor"],
      mode: "basic",
      searchApiKey: "tvly-x",
      fetchImpl: fakeFetch(calls),
    });
    expect(calls.some((call) => call.includes("tavily"))).toBe(false);
    expect(result.sources).toEqual(["Wikipedia", "Published research"]);
    expect(result.hits.map((hit) => hit.title)).toEqual([
      "Tire-pressure monitoring system (Wikipedia)",
      "Low-power bicycle tyre pressure sensing",
    ]);
    expect(result.hits[0].snippet).toBe("A tire monitor");
    expect(result.hits[1].url).toBe("https://doi.org/10.1/abc");
  });

  it("web mode adds web results first and sends only the short phrase", async () => {
    const calls: string[] = [];
    const result = await researchOnline({
      queries: ["bicycle tyre pressure sensor"],
      mode: "web",
      searchApiKey: "tvly-x",
      fetchImpl: fakeFetch(calls),
    });
    expect(result.hits[0]).toMatchObject({ title: "Valve cap sensor shop", url: "https://shop.example/cap" });
    const tavily = calls.find((call) => call.includes("tavily")) ?? "";
    expect(tavily).toContain('"query":"bicycle tyre pressure sensor"');
    expect(tavily).toContain("Bearer tvly-x");
  });

  it("reports a rejected key and still returns the free results", async () => {
    const result = await researchOnline({
      queries: ["bicycle tyre pressure sensor"],
      mode: "web",
      searchApiKey: "bad",
      fetchImpl: fakeFetch([], { tavilyStatus: 401 }),
    });
    expect(result.problems).toEqual(["Web search rejected the search key."]);
    expect(result.hits.length).toBe(2);
  });

  it("browser mode uses the built-in browser, and says so when it is not available", async () => {
    const asked: string[] = [];
    const withBrowser = await researchOnline({
      queries: ["bicycle tyre pressure sensor"],
      mode: "browser",
      fetchImpl: fakeFetch([]),
      browserSearch: async (query) => {
        asked.push(query);
        return {
          hits: [{ id: "1", title: "Sensor shop", snippet: "Buy", url: "https://shop.example/x", score: 0.95 }],
          engines: ["DuckDuckGo"],
          blocked: [],
        };
      },
    });
    expect(asked).toEqual(["bicycle tyre pressure sensor"]);
    expect(withBrowser.hits[0].title).toBe("Sensor shop");
    expect(withBrowser.sources).toContain("Web search");

    const blocked = await researchOnline({
      queries: ["bicycle tyre pressure sensor"],
      mode: "browser",
      fetchImpl: fakeFetch([]),
      browserSearch: async () => ({ hits: [], engines: [], blocked: ["DuckDuckGo", "Bing"] }),
    });
    expect(blocked.problems).toEqual(["Web search was blocked by the search engines this time."]);
    expect(blocked.hits.length).toBe(2);

    const noDesktop = await researchOnline({ queries: ["bicycle tyre pressure sensor"], mode: "browser", fetchImpl: fakeFetch([]) });
    expect(noDesktop.problems[0]).toMatch(/desktop app/);
    expect(noDesktop.hits.length).toBe(2);
  });

  it("rejects search results that ignore most of the query", () => {
    const query = "low power MEMS pressure sensor coin cell";
    expect(isRelevant(query, "Flo Rida - Low (feat. T-Pain) [Official Video] - YouTube")).toBe(false);
    expect(isRelevant(query, "Ultra-low-power MEMS pressure sensors for coin-cell devices")).toBe(true);
    expect(isRelevant("valve cap tyre pressure monitor", "About Us - Valve Corporation")).toBe(false);
    expect(isRelevant("valve cap tyre pressure monitor", "Bike It Pressure Alert Valve Cap")).toBe(true);
  });

  it("tidies search phrases", () => {
    expect(tidyQueries(["  valve cap  sensor ", "Valve cap sensor", "ab", "x".repeat(300), "four", "five5"])).toEqual([
      "valve cap sensor",
      "x".repeat(120),
      "four",
    ]);
  });
});
