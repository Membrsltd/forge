import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (...parts: string[]) => readFileSync(resolve(__dirname, "..", ...parts), "utf8");

/**
 * Asking for a goal must start an invention, not earn a lecture.
 *
 * Two real runs showed the failure. "a product to help my hair grow thicker"
 * was routed to the business laboratory on the strength of the word
 * "product", so market size and SEC filings ran while ChEMBL, RDKit and
 * docking never did, no molecule was ever examined, and the verdict came back
 * No-go 35/100 because the submission "describes only a goal with no
 * formulation, mechanism, or differentiator" — the very thing the person was
 * asking the tool to invent. "FIND A CURE FOR ASTHMA" reached the drug
 * laboratory but the exploration stage produced nothing.
 */
describe("inventing from a goal", () => {
  const router = read("labs", "agent.ts");
  const explorer = read("labs", "explorer.ts");

  /**
   * A real migraine run showed an invented molecule, "Celecoxib
   * sulfonamide to sulfone swap", credited with 25 ChEMBL bioactivities and
   * 2,045,362 adverse-event reports. Every figure was real and every one
   * belonged to celecoxib: the records are found by name, and an invented
   * structure is named after its parent.
   */
  it("gives an invented structure no records looked up under its parent's name", () => {
    const lookups = explorer.match(/if \(name[^)]*\) \{\s*try \{\s*const chembl = await fetchChemblBioactivity/g) ?? [];
    expect(lookups.length).toBe(2);
    for (const lookup of lookups) expect(lookup).toContain("name && !candidate.novel");
    // The adverse-event and trial lookups sit inside the same guarded block.
    const guarded = explorer.slice(explorer.indexOf("if (name && !candidate.novel)"));
    expect(guarded.indexOf("fetchOpenFda(name")).toBeLessThan(guarded.indexOf("candidate.domain === \"chemistry\""));
    expect(explorer).toMatch(/novel: isInvented\(proposal\) \}, \{/);
  });

  it("routes by the science that decides the outcome, not by the words used", () => {
    expect(router).toMatch(/Classify by WHAT DECIDES WHETHER IT WORKS/);
    // The specific trap: "product" is about selling, never about working.
    expect(router).toMatch(/must not by itself send you to business/);
    expect(router).toMatch(/which science would explain the failure/);
  });

  it("treats a goal with no mechanism as work to do rather than a defect", () => {
    expect(router).toMatch(/hair grow thicker.*→ primary=drug/s);
    expect(router).toMatch(/find a cure for asthma.*→ primary=drug/is);
    expect(router).toMatch(/batteries last longer.*→ primary=chemistry/is);
    expect(router).toMatch(/Never leave the schema empty because the person did not supply a mechanism/);
  });

  it("gives the explorer a schema for biology and chemistry", () => {
    // Without these the explorer returned zero candidates for those domains,
    // which is the worst possible answer to "invent me a mechanism".
    expect(explorer).toMatch(/^\s*biology: `\{"title"/m);
    expect(explorer).toMatch(/^\s*chemistry: `\{"title"/m);
  });

  it("lets it invent structures, and measures them the same way", () => {
    expect(explorer).toMatch(/You may propose molecules that do not exist yet/);
    expect(explorer).toMatch(/chemically valid SMILES/);
    // Novelty must be declared so the report can mark it as a prediction.
    expect(explorer).toMatch(/set "novel" to true/);
    expect(explorer).toMatch(/proposal\?\.novel === true/);
    expect(explorer).toMatch(/novel: isInvented\(proposal\),/);
  });

  it("scores biology and chemistry on measurements instead of a flat default", () => {
    // Previously both fell through to `default: return 50`, so a round of
    // candidates came back all-tied and round two had no hill to climb.
    expect(explorer).toMatch(/case "biology": return scoreDrug/);
    expect(explorer).toMatch(/case "chemistry": return scoreChemistry/);
    expect(explorer).toMatch(/const scoreChemistry =/);
  });

  it("treats an unparseable structure as a failed candidate, not a free pass", () => {
    expect(explorer).toMatch(/structure could not be parsed as a molecule/);
    expect(explorer).toMatch(/real\.smilesParsed = false/);
  });

  it("shows the invented candidates to the stage that writes the verdict", () => {
    // The missing link: the explorer measured candidates and the judge never
    // saw them, so the verdict was written about the vagueness of the request.
    const agent = read("labs", "agent.ts");
    expect(agent).toMatch(/Autonomous exploration invented and tested/);
    expect(agent).toMatch(/judge the BEST candidate here on its measurements/);
    expect(agent).toMatch(/Do not mark the idea down for failing to name a mechanism/);
    expect(agent).toMatch(/computational prediction that nobody has made or tested/);
  });

  it("says plainly when the tools failed to separate the candidates", () => {
    const agent = read("labs", "agent.ts");
    expect(agent).toMatch(/treat the ranking as uninformative/);
  });
});
