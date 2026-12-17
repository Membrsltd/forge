import { describe, expect, it } from "@jest/globals";
import React from "react";
import { ProjectResult } from "../src/features/projects/ProjectResult";
import { resolveVerdict } from "../src/lib/verdict";
import { byClass, find, findAll, hasClass, kids, render, text, visibleText, words, type El } from "./html";
import { longText, project, report } from "./fixtures/result";

const noop = () => undefined;
const page = render(
  <ProjectResult
    project={project}
    initialReport={report}
    onBack={noop}
    onEditIdea={noop}
    onRunAgain={noop}
    onRunScenarios={noop}
    onOpenReport={noop}
    onOpenWorkshop={noop}
    onOpenSettings={noop}
  />,
);
const root = kids(page)[0];
const summary = byClass(page, "summary-card");
const fact = (label: string) =>
  findAll(summary ?? page, (x) => hasClass(x, "summary-card__fact")).find((f) => text(f).startsWith(label));

describe("ProjectResult opens with a short summary", () => {
  it("renders the saved result it is given instead of a loading screen", () => {
    expect(hasClass(root, "result")).toBe(true);
    expect(text(page)).toContain(project.name);
  });

  it("puts a summary card straight after the page heading", () => {
    const blocks = kids(root);
    const head = blocks.findIndex((b) => b.tag === "header");
    expect(head).toBeGreaterThanOrEqual(0);
    expect(blocks[head + 1] && hasClass(blocks[head + 1], "summary-card")).toBe(true);
  });

  it("states the verdict in words", () => {
    const verdict = resolveVerdict("Hold", 61);
    expect(summary).toBeDefined();
    expect(text(byClass(summary!, "summary-card__eyebrow")!)).toContain(verdict.label);
    expect(text(byClass(summary!, "summary-card__title")!)).toBe(verdict.meaning);
  });

  it("gives the key numbers as labelled facts", () => {
    expect(fact("Overall score") && text(fact("Overall score")!)).toMatch(/61\s*\/\s*100/);
    expect(fact("Targets met together") && text(fact("Targets met together")!)).toMatch(/34%.*20,000 trials/);
    expect(fact("Sources checked") && text(fact("Sources checked")!)).toMatch(/\b6\b/);
  });

  it("names the next action and offers a way to act on it", () => {
    const action = summary && byClass(summary, "summary-card__action");
    expect(action).toBeDefined();
    // A Hold with standing objections: the first thing to do is settle them.
    expect(visibleText(action!)).toContain("Run a 72-hour hold test at 43 °C with the larger pack");
    expect(find(action!, (x) => x.tag === "button")).toBeDefined();
  });

  it("keeps the summary short: one reason, not the whole rationale", () => {
    expect(words(visibleText(summary!))).toBeLessThanOrEqual(80);
    expect(visibleText(summary!)).toContain("The cooler holds 2–8 °C for about 50 hours");
    expect(visibleText(summary!)).not.toContain("so the gap is a sizing problem");
  });
});

describe("ProjectResult keeps the long text in collapsed Details", () => {
  const details = findAll(page, (x) => x.tag === "details");

  it.each(Object.entries(longText))("hides %s until it is asked for", (_name, value) => {
    // Rendered, so nothing was dropped ...
    expect(text(page)).toContain(value);
    // ... but not visible until a Details section is opened.
    expect(visibleText(page)).not.toContain(value);
  });

  it("uses the shared Details component for every fold, all collapsed", () => {
    expect(details.length).toBeGreaterThan(0);
    for (const d of details) {
      expect(hasClass(d, "fold")).toBe(true);
      expect("open" in d.attrs).toBe(false);
    }
  });

  it("says what is inside each fold before it is opened", () => {
    for (const d of details) {
      const hint = byClass(d, "fold__hint") as El;
      expect(hint).toBeDefined();
      expect(text(hint).length).toBeGreaterThan(0);
    }
  });

  it("opens on a fraction of the page's text", () => {
    const visible = words(visibleText(page));
    const total = words(text(page));
    expect(visible).toBeLessThan(450);
    expect(total).toBeGreaterThan(visible * 3);
  });
});

describe("ProjectResult keeps every existing part of the page", () => {
  const headings = findAll(page, (x) => x.tag === "h2").map(text);

  it.each([
    "How it scored",
    "Numerical tests",
    "Real-world simulations",
    "Critical review",
    "Biggest risks",
    "Can it be built?",
    "Does it already exist?",
    "Go deeper",
  ])("still has the %s section heading in view", (heading) => {
    expect(headings).toContain(heading);
    expect(visibleText(page)).toContain(heading);
  });

  it("still offers export, edit and the four onward routes", () => {
    const buttons = findAll(page, (x) => x.tag === "button").map(visibleText);
    expect(buttons.some((b) => b.includes("Export PDF"))).toBe(true);
    expect(buttons.some((b) => b.includes("Edit and re-run"))).toBe(true);
    expect(findAll(page, (x) => hasClass(x, "tile"))).toHaveLength(4);
  });

  it("still shows the scores at a glance", () => {
    for (const label of ["Buildable", "Original", "Simple to build", "Cost realistic", "Resilient"]) {
      expect(visibleText(byClass(page, "scores")!)).toContain(label);
    }
  });

  it("still tells the reader which targets the app assumed", () => {
    expect(text(page)).toContain("assumed <= 8 kg");
    expect(visibleText(page)).toMatch(/1 of 3 targets/);
  });
});
