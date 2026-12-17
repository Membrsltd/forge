// The built-in research browser (research-browser.ts): reading search results
// off each engine's page, falling back from one engine to the next, reading a
// page, and not running at all when research is off.
//
// No browser is started. Outside the desktop app the research browser drives
// an installed Chrome over its debugging pipe; here `spawn` hands back a fake
// Chrome that answers that protocol from fixture pages. The browser never
// uses fetch, so global fetch is mocked and must not be called; the free
// sources (Wikipedia, Crossref) take their own fetch, which is a fake too.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

let mockUserDataDir = "";
jest.mock("electron", () => ({
  app: { getPath: (name: string) => (name === "userData" ? mockUserDataDir : `${mockUserDataDir}/${name}`) },
}));

type Spawned = { executable: string; args: string[]; child: FakeChrome };
const mockSpawned: Spawned[] = [];
jest.mock("node:child_process", () => {
  const actual = jest.requireActual("node:child_process");
  return {
    ...actual,
    spawn: (executable: string, args: string[]) => {
      // eslint-disable-next-line @typescript-eslint/no-use-before-define
      const child = new FakeChrome();
      mockSpawned.push({ executable, args, child });
      return child;
    },
  };
});

import { browserReadPage, browserSearch, disposeResearchBrowser, researchBrowserKind } from "../research-browser.js";
import { researchOnline } from "../research.js";

// ----------------------------------------------------------- the fake Chrome

/** What each address shows; an Error means the page fails to load. */
let pages: (url: string) => string | Error = () => "<html><body></body></html>";
const visited: string[] = [];
const protocol: { method: string; params: Record<string, unknown> }[] = [];

class FakeChrome extends EventEmitter {
  exitCode: number | null = null;
  killed = false;
  private current = "about:blank";
  private readonly output = new EventEmitter();
  private buffer = "";
  readonly stdio: unknown[];

  constructor() {
    super();
    const input = {
      write: (chunk: string) => {
        this.buffer += chunk;
        let end: number;
        while ((end = this.buffer.indexOf("\0")) !== -1) {
          const raw = this.buffer.slice(0, end);
          this.buffer = this.buffer.slice(end + 1);
          this.answer(JSON.parse(raw) as { id: number; method: string; params: Record<string, unknown> });
        }
        return true;
      },
    };
    this.stdio = [null, null, null, input, this.output];
  }

  private reply(message: unknown) {
    // Chrome answers on its own pipe, later, and NUL-terminated.
    setImmediate(() => this.output.emit("data", Buffer.from(`${JSON.stringify(message)}\0`)));
  }

  private answer({ id, method, params }: { id: number; method: string; params: Record<string, unknown> }) {
    protocol.push({ method, params });
    switch (method) {
      case "Browser.getVersion":
        return this.reply({ id, result: { userAgent: "Mozilla/5.0 HeadlessChrome/126.0.0.0 Safari/537.36" } });
      case "Target.createTarget":
        return this.reply({ id, result: { targetId: "target-1" } });
      case "Target.attachToTarget":
        return this.reply({ id, result: { sessionId: "session-1" } });
      case "Page.navigate": {
        this.current = String(params.url);
        visited.push(this.current);
        // A page that cannot be loaded fails at navigation, as Chrome reports it.
        const target = pages(this.current);
        if (target instanceof Error) return this.reply({ id, error: { message: target.message } });
        return this.reply({ id, result: { frameId: "frame-1" } });
      }
      case "Runtime.evaluate": {
        const page = pages(this.current);
        if (page instanceof Error) return this.reply({ id, error: { message: page.message } });
        return this.reply({ id, result: { result: { type: "string", value: page } } });
      }
      default:
        return this.reply({ id, result: {} });
    }
  }

  kill() {
    this.killed = true;
    this.exitCode = 0;
    this.emit("exit", 0);
    return true;
  }
}

// ---------------------------------------------------------------- fixtures

const QUERY = "bicycle tyre pressure sensor";
const result = (url: string, title: string, snippet: string) =>
  `<div class="result"><h2><a href="${url}">${title}</a></h2><p>${snippet}</p></div>`;
const ddgLink = (url: string) => `//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}&amp;rut=abc`;
const page = (body: string) => `<!doctype html><html><head><title>results</title><script>var x = "<a href='https://script.example/'>no</a>";</script></head><body>${body}</body></html>`;
const CHALLENGE = page(`<form id="challenge-form"><h1>Are you a robot?</h1><p>Select all squares with bicycles.</p></form>`);
const EMPTY = page(`<p>No results.</p>`);

/** DuckDuckGo's own page: redirect links, an advert, an engine link, one unrelated result and one local address. */
const DDG_RESULTS = page(
  [
    `<a href="https://duckduckgo.com/settings">Settings for this search page</a>`,
    // The engines' own links, worded like results: only the engine-host rule drops them.
    result("https://duckduckgo.com/?q=bicycle+tyre+pressure+sensor+review", "More bicycle tyre pressure sensor results", "Search again for a bicycle tyre pressure sensor."),
    result("https://www.bing.com/search?q=bicycle+tyre+pressure+sensor", "Bicycle tyre pressure sensor - Bing search", "Bicycle tyre pressure sensor results on Bing."),
    result(ddgLink("https://www.tyrewiz.example/sensor"), "Bicycle tyre pressure sensor review", "A tyre sensor for bicycle valves that reports pressure to a phone."),
    result(ddgLink("https://shop.example/valve-cap"), "Valve cap pressure sensor for bicycle tyres", "Pressure sensors that screw onto Presta valves."),
    result("https://unrelated.example/cake", "Lemon drizzle cake recipe for beginners", "Bake for forty minutes."),
    result("http://192.168.1.20/admin", "Bicycle tyre pressure sensor admin page", "Router page about a bicycle sensor."),
    result(ddgLink("https://forum.example/thread/9"), "Forum: which tyre pressure sensor for a bicycle?", "Riders compare pressure sensors."),
    result(ddgLink("https://wiki.example/TPMS"), "Tyre-pressure monitoring for bicycles explained", "How a pressure sensor in a tyre works."),
  ].join("\n")
);

const routes = (table: Record<string, string | Error>) => (url: string) => {
  for (const [prefix, value] of Object.entries(table)) if (url.startsWith(prefix)) return value;
  return EMPTY;
};
const ENGINE = {
  ddg: "https://duckduckgo.com/",
  ddgSimple: "https://html.duckduckgo.com/",
  qwant: "https://www.qwant.com/",
  brave: "https://search.brave.com/",
  mojeek: "https://www.mojeek.com/",
  bing: "https://www.bing.com/",
};

// ------------------------------------------------------------------ harness

const fetchMock = jest.fn(async () => {
  throw new Error("the research browser must not use fetch");
});

beforeEach(() => {
  mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-research-browser-"));
  // An installed browser: the file only has to exist, it is never run.
  const chrome = path.join(mockUserDataDir, "chrome");
  fs.writeFileSync(chrome, "");
  process.env.FORGE_BROWSER = chrome;
  mockSpawned.length = 0;
  visited.length = 0;
  protocol.length = 0;
  pages = routes({ [ENGINE.ddg]: DDG_RESULTS });
  fetchMock.mockClear();
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
});

afterEach(() => {
  disposeResearchBrowser();
  jest.useRealTimers();
  delete process.env.FORGE_BROWSER;
  fs.rmSync(mockUserDataDir, { recursive: true, force: true });
});

/** Runs fake time forward until the promise settles. */
const settle = async <T,>(promise: Promise<T>, maxMs = 900_000, stepMs = 100) => {
  let done = false;
  let value: T | undefined;
  let error: unknown;
  promise.then(
    (v) => {
      done = true;
      value = v;
    },
    (e) => {
      done = true;
      error = e;
    }
  );
  let elapsed = 0;
  await jest.advanceTimersByTimeAsync(0);
  while (!done && elapsed < maxMs) {
    await jest.advanceTimersByTimeAsync(stepMs);
    elapsed += stepMs;
  }
  return { done, value, error };
};

const engineOf = (url: string) => Object.entries(ENGINE).find(([, prefix]) => url.startsWith(prefix))?.[0] ?? url;
const id = (url: string) => crypto.createHash("sha1").update(url).digest("hex").slice(0, 16);

// -------------------------------------------------------------------- tests

describe("research browser: reading results (research-browser.ts)", () => {
  it("reads DuckDuckGo's results: real addresses out of its redirect links, relevant ones only, ranked", async () => {
    const { value, error } = await settle(browserSearch(QUERY));
    expect(error).toBeUndefined();
    expect(value!.engines).toEqual(["DuckDuckGo"]);
    expect(value!.blocked).toEqual([]);
    expect(value!.hits).toEqual([
      { id: id("https://www.tyrewiz.example/sensor"), title: "Bicycle tyre pressure sensor review", snippet: "A tyre sensor for bicycle valves that reports pressure to a phone.", url: "https://www.tyrewiz.example/sensor", score: 95 },
      { id: id("https://shop.example/valve-cap"), title: "Valve cap pressure sensor for bicycle tyres", snippet: "Pressure sensors that screw onto Presta valves.", url: "https://shop.example/valve-cap", score: 90 },
      { id: id("https://forum.example/thread/9"), title: "Forum: which tyre pressure sensor for a bicycle?", snippet: "Riders compare pressure sensors.", url: "https://forum.example/thread/9", score: 85 },
      { id: id("https://wiki.example/TPMS"), title: "Tyre-pressure monitoring for bicycles explained", snippet: "How a pressure sensor in a tyre works.", url: "https://wiki.example/TPMS", score: 80 },
    ]);
    // Four relevant results from the first engine are enough: no other engine is asked.
    expect(visited.map(engineOf)).toEqual(["ddg"]);
    expect(visited[0]).toBe(`https://duckduckgo.com/?q=${encodeURIComponent(QUERY)}&ia=web`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops the search engine's own links, a page on the local network and unrelated results", async () => {
    const { value } = await settle(browserSearch(QUERY));
    const urls = value!.hits.map((hit) => hit.url);
    expect(urls).not.toContain("https://duckduckgo.com/settings");
    expect(urls.some((url) => /duckduckgo\.com|bing\.com/.test(url ?? ""))).toBe(false);
    expect(urls).not.toContain("http://192.168.1.20/admin");
    expect(urls).not.toContain("https://unrelated.example/cake");
    expect(urls).not.toContain("https://script.example/");
  });

  it("starts Chrome headless, in its own profile, with downloads refused and its headless name hidden", async () => {
    await settle(browserSearch(QUERY));
    expect(mockSpawned).toHaveLength(1);
    expect(mockSpawned[0].executable).toBe(process.env.FORGE_BROWSER);
    expect(mockSpawned[0].args).toEqual(
      expect.arrayContaining([
        "--headless=new",
        "--remote-debugging-pipe",
        `--user-data-dir=${path.join(mockUserDataDir, "research-browser")}`,
        "--disable-extensions",
      ])
    );
    expect(protocol.find((m) => m.method === "Browser.setDownloadBehavior")?.params).toEqual({ behavior: "deny" });
    expect(protocol.find((m) => m.method === "Network.setUserAgentOverride")?.params).toEqual({
      userAgent: "Mozilla/5.0 Chrome/126.0.0.0 Safari/537.36",
    });
  });

  it("an idle browser is still open at 59 seconds and closed at 60", async () => {
    await settle(browserSearch(QUERY));
    // settle stops within 100 ms of the search finishing, when the idle timer starts.
    await jest.advanceTimersByTimeAsync(58_800);
    expect(mockSpawned[0].child.killed).toBe(false);
    await jest.advanceTimersByTimeAsync(1_200);
    expect(mockSpawned[0].child.killed).toBe(true);
  });

  it("a search started inside the last one's idle minute is not cut off when that minute ends", async () => {
    const SLOW = "nothing matches this query anywhere";
    // The second search finds nothing, so it waits on every engine and runs well past the first one's minute.
    pages = (url) => (url.includes(encodeURIComponent(SLOW)) ? EMPTY : url.startsWith(ENGINE.ddg) ? DDG_RESULTS : EMPTY);
    await settle(browserSearch(QUERY));
    await jest.advanceTimersByTimeAsync(50_000);
    const second = await settle(browserSearch(SLOW));
    expect(second.done).toBe(true);
    // The same browser ran the whole second search: it was not closed under it and started again.
    expect(mockSpawned).toHaveLength(1);
    expect(mockSpawned[0].child.killed).toBe(false);
    expect(visited.filter((url) => url.includes(encodeURIComponent(SLOW))).map(engineOf)).toEqual(["ddg", "ddgSimple", "qwant", "brave", "mojeek", "bing"]);
  });

  it("one browser serves the searches that follow, and it is closed after a minute idle", async () => {
    await settle(browserSearch(QUERY));
    await settle(browserSearch("solar bike lock charging"));
    expect(mockSpawned).toHaveLength(1);
    expect(mockSpawned[0].child.killed).toBe(false);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(mockSpawned[0].child.killed).toBe(true);
  });
});

describe("research browser: falling back from one engine to the next", () => {
  it("a robot check, an empty page and a page that fails to load each pass the search on, and the engines that answered are named", async () => {
    pages = routes({
      [ENGINE.ddgSimple]: EMPTY,
      [ENGINE.ddg]: CHALLENGE,
      [ENGINE.qwant]: new Error("net::ERR_NAME_NOT_RESOLVED"),
      [ENGINE.brave]: page(
        result("https://brave-one.example/a", "Bicycle tyre pressure sensor comparison", "Pressure sensor for bicycle tyres.") +
          result("https://shop.example/valve-cap", "Valve cap pressure sensor for bicycle tyres", "Same shop, found again.")
      ),
      [ENGINE.mojeek]: page(
        result("https://mojeek-one.example/b", "Tyre pressure sensor for a bicycle: a buyer's guide", "Guide to bicycle pressure sensors.") +
          result("https://mojeek-two.example/c", "Smart bicycle tyre sensor teardown", "Inside a tyre pressure sensor.")
      ),
    });
    const { value } = await settle(browserSearch(QUERY));
    expect(visited.map(engineOf)).toEqual(["ddg", "ddgSimple", "qwant", "brave", "mojeek"]);
    expect(value!.blocked).toEqual(["DuckDuckGo", "DuckDuckGo (simple page)", "Qwant"]);
    expect(value!.engines).toEqual(["Brave Search", "Mojeek"]);
    expect(value!.hits.map((hit) => hit.url)).toEqual([
      "https://brave-one.example/a",
      "https://mojeek-one.example/b",
      "https://shop.example/valve-cap",
      "https://mojeek-two.example/c",
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a result two engines agree on ranks above one only the first engine found", async () => {
    const shared = result("https://both.example/x", "Bicycle tyre pressure sensor field test", "Tested on a bicycle.");
    pages = routes({
      [ENGINE.ddgSimple]: page(shared),
      [ENGINE.ddg]: page(result("https://first.example/y", "Bicycle tyre pressure sensor buying guide", "For bicycles.") + shared),
    });
    const { value } = await settle(browserSearch(QUERY));
    expect(value!.engines).toEqual(["DuckDuckGo", "DuckDuckGo (simple page)"]);
    // Two results are fewer than the four it wants, so every engine is asked.
    expect(visited.map(engineOf)).toEqual(["ddg", "ddgSimple", "qwant", "brave", "mojeek", "bing"]);
    expect(value!.hits.map((hit) => hit.url)).toEqual(["https://both.example/x", "https://first.example/y"]);
  });

  it("Bing, which answers automated visits with unrelated pages, must match three of the words searched for", async () => {
    pages = routes({
      [ENGINE.bing]: page(
        result("https://bing-weak.example/a", "Bicycle pressure gauges for the workshop", "Two words only.") +
          result("https://bing-strong.example/b", "Bicycle tyre pressure monitoring kit", "Three words: bicycle, tyre, pressure.")
      ),
    });
    const { value } = await settle(browserSearch(QUERY));
    expect(value!.engines).toEqual(["Bing"]);
    expect(value!.hits.map((hit) => hit.url)).toEqual(["https://bing-strong.example/b"]);
  });

  it("every engine checking for a robot, and the second try at the first one gets through: its results are used, and it is no longer counted as blocked", async () => {
    const ddgVisits = () => visited.filter((url) => engineOf(url) === "ddg").length;
    pages = (url) => (engineOf(url) === "ddg" && ddgVisits() >= 2 ? DDG_RESULTS : CHALLENGE);
    const { value } = await settle(browserSearch(QUERY));
    expect(visited.map(engineOf)).toEqual(["ddg", "ddgSimple", "qwant", "brave", "mojeek", "bing", "ddg"]);
    expect(value!.engines).toEqual(["DuckDuckGo"]);
    expect(value!.blocked).toEqual(["DuckDuckGo (simple page)", "Qwant", "Brave Search", "Mojeek", "Bing"]);
    expect(value!.hits.map((hit) => hit.url)).toEqual([
      "https://www.tyrewiz.example/sensor",
      "https://shop.example/valve-cap",
      "https://forum.example/thread/9",
      "https://wiki.example/TPMS",
    ]);
  });

  it("the engine that gets through on the second try is the one taken off the blocked list, not whichever is first", async () => {
    // DuckDuckGo fails to load (blocked, but not a check); its simple page is the first to ask for a check.
    const simpleVisits = () => visited.filter((url) => engineOf(url) === "ddgSimple").length;
    pages = (url) => {
      const engine = engineOf(url);
      if (engine === "ddg") return new Error("net::ERR_CONNECTION_RESET");
      if (engine === "ddgSimple" && simpleVisits() >= 2) return DDG_RESULTS;
      return CHALLENGE;
    };
    const { value } = await settle(browserSearch(QUERY));
    expect(visited.map(engineOf)).toEqual(["ddg", "ddgSimple", "qwant", "brave", "mojeek", "bing", "ddgSimple"]);
    expect(value!.engines).toEqual(["DuckDuckGo (simple page)"]);
    expect(value!.blocked).toEqual(["DuckDuckGo", "Qwant", "Brave Search", "Mojeek", "Bing"]);
    expect(value!.hits).toHaveLength(4);
  });

  it("every engine checking for a robot: tried once more, then reported as blocked by all six, with no hits", async () => {
    pages = () => CHALLENGE;
    const { value } = await settle(browserSearch(QUERY));
    expect(value!.hits).toEqual([]);
    expect(value!.engines).toEqual([]);
    expect(value!.blocked).toEqual(["DuckDuckGo", "DuckDuckGo (simple page)", "Qwant", "Brave Search", "Mojeek", "Bing"]);
    // Six engines, then the first one that asked for a check once more.
    expect(visited.map(engineOf)).toEqual(["ddg", "ddgSimple", "qwant", "brave", "mojeek", "bing", "ddg"]);
  });

  it("a robot check that clears by itself is read once it has", async () => {
    let checks = 0;
    pages = (url) => {
      if (!url.startsWith(ENGINE.ddg)) return EMPTY;
      checks += 1;
      return checks <= 3 ? CHALLENGE : DDG_RESULTS;
    };
    const { value } = await settle(browserSearch(QUERY));
    expect(value!.engines).toEqual(["DuckDuckGo"]);
    expect(value!.hits).toHaveLength(4);
    // Read on the first visit, once the check cleared: no other engine was needed.
    expect(visited.map(engineOf)).toEqual(["ddg"]);
  });

  it("a search cancelled before it starts opens no page", async () => {
    const controller = new AbortController();
    controller.abort();
    const { value } = await settle(browserSearch(QUERY, { signal: controller.signal }));
    expect(value!.hits).toEqual([]);
    expect(visited).toEqual([]);
  });

  it("with no browser installed: says so, and research falls back to the free sources", async () => {
    // No browser anywhere the module looks (FORGE_BROWSER, PATH, the usual folders), whatever this machine has.
    const exists = jest.spyOn(fs, "existsSync").mockReturnValue(false);
    try {
      expect(researchBrowserKind()).toBeNull();
      const { error } = await settle(browserSearch(QUERY));
      expect((error as Error).message).toBe("No browser is available for research.");
      const freeFetch = jest.fn(async (url: string) => ({
        ok: true,
        status: 200,
        json: async () => (url.includes("wikipedia") ? { query: { search: [{ pageid: 1, title: "Tyre-pressure monitoring system", snippet: "TPMS" }] } } : { message: { items: [] } }),
      }));
      const found = await researchOnline({ queries: [QUERY], mode: "browser", browserSearch: undefined, fetchImpl: freeFetch as never });
      expect(found.problems).toContain("Built-in web search needs the desktop app, or Chrome, Edge or Chromium installed, so only the free sources were used.");
      expect(found.sources).toEqual(["Wikipedia"]);
      expect(mockSpawned).toEqual([]);
    } finally {
      exists.mockRestore();
    }
  });
});

describe("research browser: reading a page", () => {
  it("returns the page's readable text, without its menus and scripts", async () => {
    const article = "The sensor screws onto a Presta valve and reports pressure every ten seconds over Bluetooth Low Energy.";
    pages = routes({
      "https://www.tyrewiz.example/sensor": `<html><body><nav>Home Shop Account Basket Help Contact</nav><script>track()</script><article><p>${article}</p><p>${article.replace("ten", "twenty")}</p></article></body></html>`,
    });
    const { value } = await settle(browserReadPage("https://www.tyrewiz.example/sensor"));
    expect(value).toContain("The sensor screws onto a Presta valve");
    expect(value).not.toMatch(/Basket|track\(\)/);
    expect(visited).toEqual(["https://www.tyrewiz.example/sensor"]);
  });

  it.each([
    ["a page on this computer", "http://localhost:3000/"],
    ["a page on the local network", "http://10.0.0.7/status"],
    ["a file, not a page", "https://example.org/report.pdf"],
    ["not a web address", "file:///etc/passwd"],
  ])("refuses %s without opening it", async (_name, url) => {
    const { value } = await settle(browserReadPage(url));
    expect(value).toBe("");
    expect(visited).toEqual([]);
  });

  it.each([
    // Each detector alone: the check's markup with ordinary words, then the check's words with no markup.
    ["by its markup only (a reCAPTCHA box)", `<div class="g-recaptcha" data-sitekey="x"></div><p>Please complete the box below so that we can show you the article you asked for.</p>`],
    ["by its words only", `<div class="notice"><p>Verify you are human by completing the action below before you continue to read.</p></div>`],
  ])("a robot check recognised %s is read as nothing", async (_name, body) => {
    pages = () => page(body);
    const { value } = await settle(browserReadPage("https://blocked.example/article"));
    expect(value).toBe("");
  });

  it("a page that is still a robot check after waiting is read as nothing", async () => {
    // Long enough to read as text if the check were not caught.
    pages = () => page(`<div class="cf-challenge"><p>Please verify you are human by completing the action below before you continue.</p></div>`);
    const { value } = await settle(browserReadPage("https://blocked.example/article"));
    expect(value).toBe("");
  });
});

describe("research browser with research off", () => {
  it.each(["off", "basic"] as const)("research mode %s: the browser is never started and no page is opened", async (mode) => {
    const freeFetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const browser = jest.fn((query: string) => browserSearch(query));
    const read = jest.fn((url: string) => browserReadPage(url));
    await settle(researchOnline({ queries: [QUERY], mode, browserSearch: browser, readPage: read, fetchImpl: freeFetch as never }));
    expect(browser).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(mockSpawned).toEqual([]);
    expect(visited).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    // Off sends nothing at all; basic only asks the free sources.
    if (mode === "off") expect(freeFetch).not.toHaveBeenCalled();
    else expect(freeFetch).toHaveBeenCalled();
  });

  it("research mode browser (the check above can see it): the browser is started and searched", async () => {
    const freeFetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const found = await settle(
      researchOnline({ queries: [QUERY], mode: "browser", browserSearch: (query) => browserSearch(query), fetchImpl: freeFetch as never })
    );
    expect(mockSpawned).toHaveLength(1);
    expect(visited.map(engineOf)).toEqual(["ddg"]);
    expect(found.value!.sources).toContain("Web search");
  });

  it("every engine blocked is reported to the person as blocked, not as no results", async () => {
    pages = () => CHALLENGE;
    const freeFetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    const found = await settle(
      researchOnline({ queries: [QUERY], mode: "browser", browserSearch: (query) => browserSearch(query), fetchImpl: freeFetch as never })
    );
    expect(found.value!.problems).toContain("Web search was blocked by the search engines this time.");
  });
});
