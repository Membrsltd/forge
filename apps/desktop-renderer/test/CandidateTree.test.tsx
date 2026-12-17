import { describe, expect, it } from "@jest/globals";
import React from "react";
import { CandidateTree } from "../src/features/projects/CandidateTree";
import { byClass, findAll, hasClass, kids, render, text, visibleText, words } from "./html";
import { explorer, longText } from "./fixtures/result";

const tree = render(<CandidateTree explorer={explorer} />);
// The tree is the first list the component draws; each of its items is a candidate.
const nodes = kids(findAll(tree, (x) => x.tag === "ul")[0]).filter((x) => x.tag === "li");
const nodeFor = (title: string) => nodes.find((n) => visibleText(n).includes(title))!;

describe("CandidateTree leads with each candidate's headline", () => {
  it("draws one node per candidate", () => {
    expect(nodes).toHaveLength(explorer.candidates.length);
  });

  it("shows title, score and test coverage without opening anything", () => {
    for (const candidate of explorer.candidates) {
      const node = nodeFor(candidate.title);
      expect(node).toBeDefined();
      expect(visibleText(node)).toContain(`${candidate.score}/100`);
      if (candidate.tested) {
        const total = candidate.tested.measured.length + candidate.tested.missing.length;
        expect(visibleText(node)).toContain(`tested ${candidate.tested.measured.length}/${total}`);
      }
    }
  });

  it("states lineage in the headline", () => {
    expect(visibleText(nodeFor("Thicker phase-change shell"))).toContain("Refined from");
    expect(visibleText(nodeFor("Shell plus vacuum panels"))).toContain("Combined");
    expect(visibleText(nodeFor("Shell plus vacuum panels"))).toContain("predicted, never made");
  });

  it("still crowns an outright leader, and only that one", () => {
    expect(visibleText(nodeFor("Thicker phase-change shell"))).toMatch(/\btop\b/);
    expect(visibleText(nodeFor("Shell plus vacuum panels"))).not.toMatch(/\btop\b/);
  });
});

describe("CandidateTree folds the detail into collapsed Details", () => {
  const details = findAll(tree, (x) => x.tag === "details");

  it("hides the rationale and measurements until asked", () => {
    expect(text(tree)).toContain(longText.candidateRationale);
    expect(visibleText(tree)).not.toContain(longText.candidateRationale);
    expect(visibleText(tree)).not.toContain("hold 63 h");
  });

  it("names the gap as loudly as the result in the fold's hint", () => {
    const hint = visibleText(byClass(nodeFor("Shell plus vacuum panels"), "fold__hint")!);
    expect(hint).toMatch(/1 measured/);
    expect(hint).toMatch(/3 not tested/);
  });

  it("folds the stress test and repairs too", () => {
    const labels = details.map((d) => visibleText(byClass(d, "fold__label")!));
    expect(labels.some((l) => /stress/i.test(l))).toBe(true);
    expect(labels.some((l) => /repair/i.test(l))).toBe(true);
  });

  it("uses the shared Details component, collapsed, with a hint on each", () => {
    expect(details.length).toBeGreaterThanOrEqual(explorer.candidates.length);
    for (const d of details) {
      expect(hasClass(d, "fold")).toBe(true);
      expect("open" in d.attrs).toBe(false);
      expect(text(byClass(d, "fold__hint")!).length).toBeGreaterThan(0);
    }
  });

  it("opens on a fraction of its text", () => {
    expect(words(text(tree))).toBeGreaterThan(words(visibleText(tree)) * 2);
  });
});
