import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { targetIsStated, unquotedRequirements } from "../analysis-agents.js";

/**
 * Targets must come from the idea, and the citation is checked.
 *
 * Five submissions of one unchanged microwave idea produced three, four and
 * five targets. One run invented "housing stays touch-safe" and "fits standard
 * 60 cm worktop"; another dropped "cooks through" entirely. The joint pass rate
 * swung from 30% to 89% as a result, because each run was scoring a different
 * specification.
 *
 * The prompt asked for "1 to 5 targets the idea claims or needs", which lets
 * the model choose both how many and which. Research on extracting
 * requirements from text reports the same effect — broad extraction prompts
 * give inconsistent sets and narrowing scope helps, while anchoring generation
 * to a vocabulary drawn from the source prevents free invention. So each target
 * now quotes the words that state it, and the quote is verified: an unchecked
 * citation field is decoration.
 */
const idea = `Countertop Microwave Cooking Box
A kitchen box that cooks a potato in five minutes instead of an hour, without any heating element.
It must cook food through rather than only the surface, contain the radiation safely so nothing
leaks, fit on a kitchen counter, and cost under 300 pounds.`;

const accepted = (requirement: { label?: string; source?: string }) =>
  unquotedRequirements([requirement], idea).length === 0;

describe("requirement grounding", () => {
  it("accepts the targets the idea really states", () => {
    for (const source of [
      "cooks a potato in five minutes",
      "cost under 300 pounds",
      "contain the radiation safely so nothing leaks",
      "cook food through rather than only the surface",
      "fit on a kitchen counter",
    ]) {
      expect(accepted({ label: "target", source })).toBe(true);
    }
  });

  it("is not fussy about case, punctuation or a word of paraphrase", () => {
    // The job is catching invention, not punishing a reworded quote.
    expect(accepted({ label: "Price", source: "Cost under 300 pounds." })).toBe(true);
    expect(accepted({ label: "Price", source: "COST  UNDER   300 POUNDS" })).toBe(true);
    expect(accepted({ label: "Cook", source: "cooks a potato in about five minutes" })).toBe(true);
  });

  it("catches the targets that were actually invented", () => {
    // Both of these came from a real run and neither is anywhere in the idea.
    expect(accepted({ label: "Housing stays touch-safe", source: "housing stays touch-safe" })).toBe(false);
    expect(accepted({ label: "Worktop", source: "fits a standard 60 cm worktop" })).toBe(false);
    expect(accepted({ label: "Efficiency", source: "at least 65 percent magnetron efficiency" })).toBe(false);
  });

  it("treats a missing or empty citation as unsupported", () => {
    // Absent evidence is not evidence, and the field is required for a reason.
    expect(accepted({ label: "No citation", source: "" })).toBe(false);
    expect(accepted({ label: "Missing field" })).toBe(false);
    expect(unquotedRequirements([{ label: "Missing field" }], idea)[0]).toMatch(/cites nothing/);
  });

  it("names the target and the bogus quote, so the retry can fix it", () => {
    const [problem] = unquotedRequirements([{ label: "Touch-safe", source: "housing stays touch-safe" }], idea);
    expect(problem).toMatch(/Touch-safe/);
    expect(problem).toMatch(/which the idea does not say/);
  });

  it("checks each target independently", () => {
    const problems = unquotedRequirements(
      [
        { label: "Real", source: "cost under 300 pounds" },
        { label: "Invented", source: "housing stays touch-safe" },
        { label: "Also real", source: "fit on a kitchen counter" },
      ],
      idea,
    );
    // Only the invented one is reported, so the supported targets survive.
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/Invented/);
  });
});

/**
 * Stated numbers versus assumed ones.
 *
 * This is where the run-to-run variance actually lives, and two failed fixes
 * were needed to find it. Neither temperature 0 nor grounding the targets in
 * the idea's own words steadied the pass rate. Measured across five
 * submissions of one unchanged microwave idea:
 *
 *   cook time, "five minutes" in the idea    5/5 runs, every target 5
 *   price, "300 pounds" in the idea          5/5 runs, every target 300
 *   case temperature, no number in the idea  4/5 runs, targets 15, 20, 25, 50
 *   RF leakage, no number in the idea        targets 0, 0.3, 1, 5
 *
 * Where the idea states a number the app is already perfectly reproducible.
 * Where it does not, the model invents a threshold and the invention varies by
 * a factor of three. No prompt fixes that, because the information is not in
 * the idea — so the invented figures are labelled for the reader to correct
 * rather than presented as their requirement.
 */
describe("stated versus assumed targets", () => {
  it("recognises a number written in digits", () => {
    expect(targetIsStated(300, "cost under 300 pounds")).toBe(true);
    expect(targetIsStated(2.45, "radio waves at about 2.45 gigahertz")).toBe(true);
    expect(targetIsStated(300, "cost under £300")).toBe(true);
    expect(targetIsStated(1500, "no more than 1,500 kg")).toBe(true);
  });

  it("recognises a number written as a word", () => {
    // The microwave idea says "five minutes", not "5 minutes", and that target
    // was reproduced identically in all five runs.
    expect(targetIsStated(5, "cooks a potato in five minutes")).toBe(true);
    expect(targetIsStated(15, "last fifteen years")).toBe(true);
  });

  it("calls an invented threshold what it is", () => {
    // The idea says the box should not get hot, and never says how hot. Five
    // runs assumed 15, 20, 25 and 50.
    for (const target of [15, 20, 25, 50]) {
      expect(targetIsStated(target, "without getting hot itself")).toBe(false);
    }
    expect(targetIsStated(5, "contain the radiation safely so nothing leaks")).toBe(false);
    expect(targetIsStated(60, "fit on a kitchen counter")).toBe(false);
  });

  it("does not credit a number that happens to sit in the quote", () => {
    // 2.45 GHz is in the idea, but it is not a 5-minute cook time.
    expect(targetIsStated(5, "radio waves at about 2.45 gigahertz")).toBe(false);
    expect(targetIsStated(300, "cooks a potato in five minutes")).toBe(false);
  });

  it("treats an empty citation as not stated", () => {
    expect(targetIsStated(5, "")).toBe(false);
  });

  it("reaches the reader as a fixable list", () => {
    const view = readFileSync(
      resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "features", "projects", "ProjectResult.tsx"),
      "utf8",
    );
    // Named individually with their assumed values, not summarised as a
    // warning the reader can do nothing about.
    expect(view).toMatch(/targetStated === false/);
    expect(view).toMatch(/assumed \{requirement\.op\} \{requirement\.target\}/);
    expect(view).toMatch(/which states no number/);
    // And the reproducible case says so rather than staying silent.
    expect(view).toMatch(/Every target below is a number you gave/);
  });
});
