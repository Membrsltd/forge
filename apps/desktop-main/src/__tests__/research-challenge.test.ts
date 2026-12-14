import { AWAY_MS, createPersonPolicy, hostOf, waitForClear } from "../research-challenge.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * A site that answers with a "prove you are human" page used to end the
 * research for that page on the spot. The browser is a real, visible one with
 * a person beside it, so it now waits for the check to clear and, failing
 * that, asks the person.
 */
describe("a site check does not end the research", () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms: number) => void (t += ms) };
  };

  it("returns the page once the check clears by itself", async () => {
    const { now, sleep } = clock();
    const pages = ["just a moment", "just a moment", "<p>the real article</p>"];
    const html = await waitForClear({
      read: async () => pages.shift() ?? "",
      stuck: (page) => page.includes("just a moment"),
      timeoutMs: 12_000,
      now,
      sleep,
    });
    expect(html).toBe("<p>the real article</p>");
  });

  it("gives up after the time allowed, and at once when the run is stopped", async () => {
    const { now, sleep } = clock();
    const never = { read: async () => "just a moment", stuck: () => true, now, sleep };
    expect(await waitForClear({ ...never, timeoutMs: 5000 })).toBeNull();
    const stopped = new AbortController();
    stopped.abort();
    let reads = 0;
    expect(
      await waitForClear({ ...never, read: async () => ((reads += 1), "x"), timeoutMs: 5000, signal: stopped.signal })
    ).toBeNull();
    expect(reads).toBe(0);
  });

  it("does not mistake an unreadable page for a cleared one", async () => {
    const { now, sleep } = clock();
    const html = await waitForClear({
      read: async () => {
        throw new Error("window closed");
      },
      stuck: () => false,
      timeoutMs: 3000,
      now,
      sleep,
    });
    expect(html).toBeNull();
  });

  it("asks a person once, then leaves them alone if they do not answer", () => {
    let t = 0;
    const policy = createPersonPolicy(() => t);
    expect(policy.mayAsk("https://a.example/page")).toBe(true);
    policy.unanswered("https://a.example/page");
    // Away: nobody is asked about anything for a while.
    expect(policy.mayAsk("https://b.example/")).toBe(false);
    t += AWAY_MS;
    expect(policy.mayAsk("https://b.example/")).toBe(true);
    // The site they did not answer for is not raised again.
    expect(policy.mayAsk("https://a.example/other")).toBe(false);
  });

  it("moves on at once when the person presses Skip, and still asks about other sites", async () => {
    let t = 0;
    let reads = 0;
    const html = await waitForClear({
      read: async () => ((reads += 1), "just a moment"),
      stuck: () => true,
      timeoutMs: 90_000,
      skip: () => reads >= 2,
      now: () => t,
      sleep: async (ms) => void (t += ms),
    });
    expect(html).toBeNull();
    expect(t).toBeLessThan(5000);
    const policy = createPersonPolicy(() => 0);
    policy.skipped("https://a.example/page");
    expect(policy.mayAsk("https://a.example/again")).toBe(false);
    expect(policy.mayAsk("https://b.example/")).toBe(true);
  });

  it("keeps asking while the person is answering", () => {
    const policy = createPersonPolicy(() => 0);
    policy.answered();
    expect(policy.mayAsk("https://c.example/")).toBe(true);
    expect(policy.mayAsk("not a url")).toBe(false);
    expect(hostOf("https://Sub.Example.com/x")).toBe("sub.example.com");
  });

  it("is wired into both reading a page and searching", () => {
    const source = readFileSync(resolve(__dirname, "..", "research-browser.ts"), "utf8");
    // Reading a page may ask the person; a search asks only when every engine failed.
    expect(source).toMatch(/passCheck\(active, url, loaded, pageStuck, \{ askPerson: true/);
    expect(source).toMatch(/passCheck\(active, engine\.url\(query\), html, searchStuck, \{ askPerson: false/);
    expect(source).toMatch(/if \(merged\.size === 0 && challenged/);
  });
});
