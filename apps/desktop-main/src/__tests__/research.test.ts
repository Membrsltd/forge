import { effectiveResearchMode, researchOnline, tidyQueries } from "../research.js";
import { findLilyKey } from "../research-lily.js";
import { extractPageText, isRelevant, parseSearchHtml, unwrapUrl } from "../research-parse.js";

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
          hits: [{ id: "1", title: "Sensor shop", snippet: "Buy", url: "https://shop.example/x", score: 95 }],
          engines: ["DuckDuckGo"],
          blocked: [],
        };
      },
      readPage: async (url) => (url.includes("shop.example") ? "This cap flashes red when pressure is low, fits Schrader valves, and is sold in pairs for motorcycles and bicycles with a replaceable battery." : ""),
    });
    expect(asked).toEqual(["bicycle tyre pressure sensor"]);
    expect(withBrowser.hits[0].title).toBe("Sensor shop");
    expect(withBrowser.hits[0].snippet).toBe("Buy — From the page: This cap flashes red when pressure is low, fits Schrader valves, and is sold in pairs for motorcycles and bicycles with a replaceable battery.");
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

  it("reads results off a results page without relying on its layout", () => {
    const page = `<html><body><nav><a href="https://duckduckgo.com/settings">Settings</a></nav>
      <article><a href="https://shop.example/cap">shop.example › cap</a>
        <h2><a href="https://shop.example/cap"><span>Pressure Alert Valve Cap for bikes</span></a></h2>
        <div>Valve caps that monitor tyre pressure and show a red ring when it drops.</div></article>
      <article><h2><a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fmaker.example%2Ftpms">Bike tyre pressure monitor kit</a></h2>
        <div>A valve mounted monitor &amp; sensor kit.</div></article>
      <article><h2><a href="https://music.example/low">Flo Rida - Low (Official Video)</a></h2><div>Music video.</div></article>
      <script>var x = '<a href="https://evil.example">valve cap tyre pressure monitor</a>'</script>
      </body></html>`;
    const parsed = parseSearchHtml(page, "valve cap tyre pressure monitor for bikes");
    expect(parsed.challenge).toBe(false);
    expect(parsed.results.map((row) => row.url)).toEqual(["https://shop.example/cap", "https://maker.example/tpms"]);
    expect(parsed.results[0].title).toBe("Pressure Alert Valve Cap for bikes");
    expect(parsed.results[0].snippet).toContain("red ring");
    expect(parsed.results[1].snippet).toContain("monitor & sensor kit");
  });

  it("recognises a prove-you-are-human page and unwraps redirect links", () => {
    expect(parseSearchHtml("<html><body><form id='challenge-form'>Select all squares</form></body></html>", "x y").challenge).toBe(true);
    expect(unwrapUrl("https://www.bing.com/ck/a?u=a1aHR0cHM6Ly9leGFtcGxlLmNvbS9h&ntb=1")).toBe("https://example.com/a");
    expect(unwrapUrl("javascript:alert(1)")).toBe("javascript:alert(1)");
  });

  it("extracts readable article text and drops menus and scripts", () => {
    const sentence = "A tyre pressure monitoring system reports the air pressure inside each tyre to the rider in real time.";
    const page = `<html><body><nav><p>${"Home Shop Basket Account Help Contact ".repeat(3)}</p></nav>
      <main><h1>TPMS</h1><p>${sentence}</p><p>${sentence}</p><p>Accept all cookies to continue using this website and its features today.</p>
      <p>Direct systems use a sensor on each valve; indirect systems infer pressure from wheel speed sensors instead.</p>
      <script>ignore("me")</script></main><footer><p>${"Copyright terms sitemap careers ".repeat(4)}</p></footer></body></html>`;
    const text = extractPageText(page, 600);
    expect(text.startsWith(sentence)).toBe(true);
    expect(text.split(sentence).length).toBe(2);
    expect(text).toContain("Direct systems use a sensor");
    expect(text).not.toMatch(/Basket|cookies|Copyright|ignore/);
  });

  it("is on by default and respects an explicit choice", () => {
    expect(effectiveResearchMode({})).toBe("browser");
    expect(effectiveResearchMode({ researchMode: "off" })).toBe("off");
    expect(effectiveResearchMode({ researchMode: "basic" })).toBe("basic");
    expect(effectiveResearchMode({ researchMode: "nonsense" })).toBe("browser");
  });

  it("finds Lily Browser's key from the environment and ignores malformed ones", () => {
    expect(findLilyKey({ LILY_BROWSER_KEY: "  abcdef0123456789abcdef  " } as NodeJS.ProcessEnv)).toBe("abcdef0123456789abcdef");
    const fs = require("node:fs");
    const os = require("node:os");
    const path = require("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lily-"));
    const good = path.join(dir, "good.txt");
    fs.writeFileSync(good, "0123456789abcdef0123456789abcdef\n");
    expect(findLilyKey({ LILY_BROWSER_KEY_FILE: good } as NodeJS.ProcessEnv)).toBe("0123456789abcdef0123456789abcdef");
  });

  it("tidies search phrases", () => {
    expect(tidyQueries(["  valve cap  sensor ", "Valve cap sensor", "ab", "x".repeat(300), "four", "five5"])).toEqual([
      "valve cap sensor",
      "x".repeat(120),
      "four",
    ]);
  });
});
