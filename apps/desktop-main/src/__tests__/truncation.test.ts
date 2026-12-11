import { TruncatedResponseError } from "../integrations/http.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * A reply cut short at the token ceiling used to be returned as if complete.
 * stop_reason was read only when the response had no content at all, for the
 * error message, so a simulation model truncated halfway could be parsed, run
 * over 20,000 trials, and reported as a finished result. Real models measured
 * here run to 900-1450 tokens, and the ceiling on that call was 2500 — the
 * doorbell model alone used 58% of it, so this was reachable rather than
 * theoretical.
 */
const source = (file: string) =>
  readFileSync(resolve(__dirname, "..", "integrations", file), "utf8");

describe("truncated replies", () => {
  it("names the ceiling so it can be raised", () => {
    const error = new TruncatedResponseError("Anthropic", 2500);
    expect(error.limit).toBe(2500);
    expect(error.message).toMatch(/2500/);
    // The point of the message: nothing was analysed. A partial answer that
    // gets analysed anyway is the failure being prevented.
    expect(error.message).toMatch(/Nothing was analysed/i);
    expect(error).toBeInstanceOf(Error);
  });

  it("survives a missing limit", () => {
    expect(new TruncatedResponseError("OpenAI").message).toMatch(/configured/);
  });

  it("is checked before the content is used, in every client", () => {
    for (const file of ["anthropic.ts", "openai.ts"]) {
      const text = source(file);
      expect(text).toMatch(/wasTruncated|TruncatedResponseError/);
      // The guard has to come before the early return that hands back text,
      // or it can never fire on the success path — which is exactly where the
      // old code let truncation through.
      const guard = text.search(/if \(wasTruncated\(response\)\)/);
      const handBack = text.search(/const content = extractTextFromResponse\(response\)/);
      expect(guard).toBeGreaterThan(-1);
      expect(handBack).toBeGreaterThan(-1);
      expect(guard).toBeLessThan(handBack);
    }
  });

  it("recognises how each provider reports it", () => {
    expect(source("anthropic.ts")).toMatch(/"max_tokens"/);
    const openai = source("openai.ts");
    expect(openai).toMatch(/finish_reason === "length"/);
    // The /responses shape says it differently, and that path is also used.
    expect(openai).toMatch(/max_output_tokens|incomplete/);
  });

  it("keeps the ceilings well clear of real output", () => {
    // Measured: the largest real simulation model was ~1450 tokens, and the
    // call that writes it had a 2500 ceiling. Nothing in the analysis path
    // should sit that close to a real payload again.
    const agents = readFileSync(resolve(__dirname, "..", "analysis-agents.ts"), "utf8");
    const ceilings = [...agents.matchAll(/maxTokens: (\d+)/g)].map((match) => Number(match[1]));
    expect(ceilings.length).toBeGreaterThan(0);
    for (const ceiling of ceilings) expect(ceiling).toBeGreaterThanOrEqual(1200);
    // The model-writing call is the one that matters most.
    expect(Math.max(...ceilings)).toBeGreaterThanOrEqual(9000);
  });
});
