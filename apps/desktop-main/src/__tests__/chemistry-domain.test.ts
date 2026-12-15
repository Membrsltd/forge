import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ALLOWED_DOMAINS, pickSecondaryDomains } from "../labs/agent.js";

/**
 * The chemistry domain exists because a real end-to-end run exposed a gap: an
 * idea for a colorimetric lead-detection strip — a chemistry problem by any
 * reading — was classified "business", so RDKit and the materials table never
 * ran even though both were installed and working.
 *
 * These are source-level assertions rather than behavioural ones because the
 * router is a live LLM call. They cannot prove the model classifies well, but
 * they do prove the domain is reachable: that it is offered to the router,
 * accepted by the validator, and wired to labs that exist. Without all three,
 * a chemistry idea has nowhere to go and lands in whatever fits least badly.
 */
describe("chemistry domain routing", () => {
  const agentPath = resolve(__dirname, "..", "labs", "agent.ts");
  const dbPath = resolve(__dirname, "..", "db.ts");

  const agent = () => {
    expect(existsSync(agentPath)).toBe(true);
    return readFileSync(agentPath, "utf8");
  };

  it("offers chemistry to the router as a choosable domain", () => {
    const source = agent();
    // The prompt has to describe the domain, or the model never picks it.
    expect(source).toMatch(/^- chemistry —/m);
    expect(source).toMatch(/sensor, coating, or material/);
  });

  it("gives the router an input schema it can fill with concrete values", () => {
    const source = agent();
    // Without a schema the branch receives no compounds or materials and
    // silently does nothing, which looks identical to not being wired at all.
    expect(source).toMatch(/- chemistry: \{"compounds"/);
    expect(source).toMatch(/"materials": \[/);
    // Inventing a structure for a real substance would produce confident
    // numbers about a molecule nobody asked for.
    expect(source).toMatch(/omit a compound rather than inventing a structure/);
  });

  it("accepts chemistry through the allow-list the router output is checked against", () => {
    // Checked against the exported value rather than the text of the source,
    // so renaming the constant cannot break the test and deleting the entry
    // cannot pass it.
    expect(ALLOWED_DOMAINS).toContain("chemistry");
    expect(pickSecondaryDomains("drug", ["chemistry"])).toEqual(["chemistry"]);
  });

  it("routes the chemistry domain to labs that actually exist", () => {
    const source = agent();
    // One block per domain, now reached for the primary domain and for any
    // secondary the router picked; multi-domain.test.ts proves it behaviourally.
    expect(source).toMatch(/if \(activeDomain === "chemistry"\)/);
    // Both tools are verified working; the bug was never that they were
    // broken, only that nothing called them for this kind of idea.
    expect(source).toMatch(/runMaterialLookup/);
    expect(source).toContain("runCheminfo");
    // The import has to be there too, or it is a reference error at runtime.
    expect(source).toMatch(/^\s+runMaterialLookup,$/m);
  });

  it("reports a missing chemistry toolkit instead of silently skipping it", () => {
    const source = agent();
    // A chemistry verdict reached without ever running chemistry should say so.
    expect(source).toMatch(/probe\.canCheminfo/);
    expect(source).toMatch(/chemistry toolkit \(RDKit\) is not installed/);
  });

  it("records materials with provenance so a figure can be checked", () => {
    const source = agent();
    // A density with no source is indistinguishable from a guess.
    expect(source).toMatch(/provenance: String\(found\.provenance/);
    // Typed reads, not `as any`: the cast that used to be here let the lab's
    // field names go stale without a compile error, which would have written
    // nulls into the report silently. Comments are stripped first, because the
    // comment explaining this names the old pattern.
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(code).not.toMatch(/\(found as any\)/);
  });

  it("declares chemistry and the materials flag on the stored result type", () => {
    const db = readFileSync(dbPath, "utf8");
    expect(db).toMatch(/\|\s*"chemistry"/);
    // The flag is how a reader of the report tells "ran and found nothing"
    // apart from "never ran".
    expect(db).toMatch(/materials: boolean;/);
    expect(db).toMatch(/densityKgPerM3: number \| null;/);
  });

  it("initialises the materials flag to false with the other lab flags", () => {
    const source = agent();
    // An undefined flag is falsy, so this would pass unnoticed while making
    // the report's "ran" block incomplete.
    expect(source).toMatch(/explorer: false, materials: false/);
  });
});
