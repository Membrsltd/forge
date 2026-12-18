import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { trimToWord } from "../labs/explorer.js";

/**
 * Text that stops mid-word reads as a glitch.
 *
 * Driving the real interface and reading the result page with a person's eyes
 * showed candidates ending "...before condensation, improvin" and "...desert
 * studio, Phoenix" — a plain slice at 240 characters, with nothing to say that
 * anything had been cut. A reader cannot tell that from an analysis that ran
 * out of things to say, which is exactly the impression this product must not
 * give.
 */
describe("trimToWord", () => {
  it("leaves text that already fits completely alone", () => {
    expect(trimToWord("Short enough.", 240)).toBe("Short enough.");
    // No ellipsis should appear on text that was never cut.
    expect(trimToWord("Short enough.", 240)).not.toMatch(/…/);
  });

  it("never splits a word in half", () => {
    const text = "Silica-gel rotor adsorbs moisture at night and desorbs into a small sealed loop, improving yield";
    const out = trimToWord(text, 60);
    expect(out.length).toBeLessThanOrEqual(60);
    // The real regression: the old code produced "improvin".
    expect(out).not.toMatch(/improvin$/);
    const lastWord = out.replace(/…$/, "").trim().split(" ").pop()!;
    expect(text).toContain(lastWord);
  });

  it("marks that something was removed", () => {
    const out = trimToWord("a".repeat(50) + " " + "b".repeat(50), 60);
    expect(out).toMatch(/…$/);
  });

  it("prefers a sentence end when that keeps most of the text", () => {
    const text = "Replace the Peltier with an R-290 rotary micro-compressor. It scales better for humid rooms.";
    const out = trimToWord(text, 70);
    expect(out).toBe("Replace the Peltier with an R-290 rotary micro-compressor.");
    // Ending on a full stop needs no ellipsis: nothing looks broken.
    expect(out).not.toMatch(/…/);
  });

  it("does not end on a stray comma before the ellipsis", () => {
    expect(trimToWord("one two three, four five six seven", 20)).not.toMatch(/,…$/);
  });

  it("stays within the limit it was given", () => {
    for (const limit of [10, 24, 60, 120, 240]) {
      expect(trimToWord("word ".repeat(200), limit).length).toBeLessThanOrEqual(limit);
    }
  });
});

/**
 * Do not announce a winner that the scoring did not pick.
 *
 * A real run produced twelve candidates that every one scored 20/100, and the
 * page still said "Top candidate: ..." and drew one with an accent border and
 * a "top" badge. The order came from the sort, not from any difference the
 * tools measured, so that presented an arbitrary choice as a result.
 */
describe("ties in autonomous exploration", () => {
  const renderer = (...file: string[]) =>
    readFileSync(resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "features", "projects", ...file), "utf8");
  const ui = renderer("ProjectResult.tsx");
  // The candidate list moved into its own component when it became a lineage
  // tree; the rule it has to keep lives there now.
  const tree = renderer("CandidateTree.tsx");

  it("says the candidates tied instead of crowning one", () => {
    expect(ui).toMatch(/candidates scored the same/);
    expect(ui).toMatch(/did not\s*\n?\s*find one approach better than another/);
  });

  it("only marks a leader when the top score is not shared", () => {
    expect(tree).toMatch(/const outright =/);
    expect(tree).toMatch(/isTop=\{outright &&/);
    // The badge itself must be behind that flag, not merely near it.
    expect(tree).toMatch(/\{isTop && \(/);
    expect(tree).toMatch(/filter\(\(c\) => c\.score === best\.score\)\.length === 1/);
    // The rule only holds on the page if the page draws the candidates
    // through that component, and does not crown one itself as it once did.
    expect(ui).toMatch(/<CandidateTree explorer=\{labs\.explorer/);
    expect(ui).not.toMatch(/>top</);
  });

  /**
   * The result page is a summary; ReportViewer holds the complete document.
   * Long reference lists were making it 10.7 screens with 3557 words at once,
   * and because the cards sit in grid rows whose height is the taller card,
   * each oversized card turned into blank space beside its neighbour.
   */
  it("folds the long reference lists away without removing them", () => {
    // Eight are listed; the label must not call eight "all" when more were tried.
    expect(ui).toMatch(/See the top 8 of the \$\{labs\.explorer\.candidates\.length\} approaches/);
    expect(ui).toMatch(/See all \$\{labs\.explorer\.candidates\.length\} approaches/);
    // And the tree really does cap what it draws, so the label is not a lie.
    expect(tree).toMatch(/limit = 8/);
    expect(tree).toMatch(/explorer\.candidates\.slice\(0, limit\)/);
    expect(ui).toMatch(/papers?\{labs\.papers\.length === 1 \? "" : "s"\} found/);
    expect(ui).toMatch(/sources?\{sources\.length === 1 \? "" : "s"\} checked/);
  });
});

/*
 * A repair reports how many figures it fixed, not which.
 *
 * RedesignPanel showed each attempt's break counts ("1 -> 0"), which tells a
 * reader how many figures moved but never which ones, so they could not tell
 * whether the repair touched the figure they cared about. The names and the
 * conditions are already measured and stored on the variation run's `broke`
 * list; the panel simply was not given them.
 *
 * Ported from lily/swarm-1707492ce-1, whose panel framed this well but read it
 * from an `originalBreaks` field the main process does not emit. The idea was
 * sound, the field was not: this reads the real one.
 */
describe("a repair says which figures it was fixing", () => {
  const renderer = (...file: string[]) =>
    readFileSync(resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "features", "projects", ...file), "utf8");
  const panel = renderer("RedesignPanel.tsx");
  const tree = renderer("CandidateTree.tsx");

  it("names the broken figures and the conditions that broke them", () => {
    expect(panel).toMatch(/Breaks to fix:/);
    expect(panel).toMatch(/under \$\{item\.underConditions\.join\(", "\)\}/);
    expect(panel).toMatch(/\$\{item\.label\}/);
  });

  it("reads them from the variation run rather than a field of its own", () => {
    // The shape the main process really stores: see LabResults.explorer
    // .variation.broke in db.ts.
    expect(panel).toMatch(/breaks\?: \{ label: string; underConditions: string\[\] \}\[\]/);
    expect(panel).not.toMatch(/originalBreaks/);
  });

  it("is wired at every place the panel is mounted", () => {
    const mounts = tree.match(/<RedesignPanel/g) ?? [];
    expect(mounts.length).toBeGreaterThan(0);
    // Every mount passes the breaks, or the section silently never appears.
    expect(tree.match(/breaks=\{[^}]*\.broke\}/g) ?? []).toHaveLength(mounts.length);
  });

  it("stays out of the way when nothing broke", () => {
    expect(panel).toMatch(/breaks && breaks\.length > 0 && <BreaksToFix/);
  });
});

describe("margins and stress mix read honestly", () => {
  const renderer = (...file: string[]) =>
    readFileSync(resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "features", "projects", ...file), "utf8");
  const marginPanel = renderer("MarginPanel.tsx");
  const marginFormat = renderer("marginFormat.ts");
  const jobExport = renderer("JobExport.tsx");

  it("uses the exact sample share label, Wilson interval, and bounded-range wording", () => {
    expect(marginPanel).toContain("share of sampled combinations within these ranges");
    expect(marginPanel).toMatch(/95% Wilson interval/);
    expect(marginPanel).toMatch(/not a\s*\n?\s*real-world probability/);
    expect(marginFormat).toMatch(/breaks at \$\{formatFactor\(item\.flipFactor\)\}× the stated \$\{item\.label\}/);
    expect(marginFormat).toMatch(/end of range searched, not a claim of no limit/);
  });

  it("shows honest states for budget, noAxes, noLine, notReached, and subsystem grouping", () => {
    for (const src of [marginPanel, marginFormat, jobExport]) {
      expect(src).toMatch(/stoppedBecause/);
      expect(src).toMatch(/isStoppedEarly/);
      expect(src).toMatch(/noAxes/);
      expect(src).toMatch(/no-axes/);
      expect(src).toMatch(/noLine/);
      expect(src).toMatch(/notReached/);
      expect(src).toMatch(/no line drawn is not a pass/i);
      expect(src).toMatch(/stopped before every check finished/);
    }

    expect(marginFormat).toMatch(/export const groupMarginsBySubsystem/);
    expect(marginPanel).toMatch(/groupMarginsBySubsystem\(margin\.margins\)/);
    expect(marginPanel).toMatch(/<StoppedEarlyNotice/);
  });
});
