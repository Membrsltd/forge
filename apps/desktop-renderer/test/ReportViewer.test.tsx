import { describe, expect, it } from "@jest/globals";
import React from "react";
import { ReportViewer } from "../src/features/report/ReportViewer";
import { resolveVerdict } from "../src/lib/verdict";
import { byClass, findAll, hasClass, kids, render, text, visibleText, words } from "./html";
import { report, reportLongText } from "./fixtures/report";

const page = render(<ReportViewer projectId={report.projectId} initialReport={report} onBack={() => undefined} />);
const root = kids(page)[0];
const summary = byClass(page, "summary-card");
const fact = (label: string) =>
  findAll(summary ?? page, (x) => hasClass(x, "summary-card__fact")).find((f) => text(f).startsWith(label));

describe("ReportViewer opens with a short summary", () => {
  it("renders the saved report it is given instead of a loading screen", () => {
    expect(hasClass(root, "report")).toBe(true);
    expect(byClass(page, "report__loader")).toBeUndefined();
    expect(visibleText(page)).toContain("Full report");
  });

  it("puts a summary card straight after the page heading", () => {
    const blocks = kids(root);
    const head = blocks.findIndex((b) => b.tag === "header");
    expect(head).toBeGreaterThanOrEqual(0);
    expect(blocks[head + 1] && hasClass(blocks[head + 1], "summary-card")).toBe(true);
  });

  it("states the verdict in the same words as the result page", () => {
    const verdict = resolveVerdict("Hold", 61);
    expect(summary).toBeDefined();
    expect(text(byClass(summary!, "summary-card__eyebrow")!)).toContain(verdict.label);
    expect(text(byClass(summary!, "summary-card__title")!)).toBe(verdict.meaning);
  });

  it("gives the key numbers as labelled facts", () => {
    expect(fact("Overall score") && text(fact("Overall score")!)).toMatch(/61\s*\/\s*100/);
    expect(fact("Confidence") && text(fact("Confidence")!)).toMatch(/62%/);
    expect(fact("Sources checked") && text(fact("Sources checked")!)).toMatch(/\b6\b/);
  });

  it("names the next action and offers a way to act on it", () => {
    const action = summary && byClass(summary, "summary-card__action");
    expect(action).toBeDefined();
    expect(visibleText(action!)).toContain("Run a 72-hour hold test at 43 °C with the larger pack");
    expect(findAll(action!, (x) => x.tag === "button").length).toBeGreaterThan(0);
  });

  it("keeps the summary short: one reason, not the whole rationale", () => {
    expect(words(visibleText(summary!))).toBeLessThanOrEqual(80);
    expect(visibleText(summary!)).toContain("The cooler holds 2–8 °C for about 50 hours");
    expect(visibleText(summary!)).not.toContain(reportLongText.rationaleTail);
  });
});

describe("ReportViewer keeps the long text in collapsed Details", () => {
  const details = findAll(page, (x) => x.tag === "details");

  it.each(Object.entries(reportLongText))("hides %s until it is asked for", (_name, value) => {
    expect(text(page)).toContain(value);
    expect(visibleText(page)).not.toContain(value);
  });

  it("uses the shared Details component for every fold, all collapsed, each with a hint", () => {
    expect(details.length).toBeGreaterThan(0);
    for (const d of details) {
      expect(hasClass(d, "fold")).toBe(true);
      expect("open" in d.attrs).toBe(false);
      expect(text(byClass(d, "fold__hint")!).length).toBeGreaterThan(0);
    }
  });

  it("opens on a fraction of the page's text", () => {
    const visible = words(visibleText(page));
    expect(visible).toBeLessThan(350);
    expect(words(text(page))).toBeGreaterThan(visible * 2);
  });
});

describe("ReportViewer keeps every existing part of the page", () => {
  it("still offers PDF export and the detail toggle in view", () => {
    const buttons = findAll(page, (x) => x.tag === "button").map(visibleText);
    expect(buttons).toContain("Export PDF");
    expect(buttons).toContain("Show all detail");
    expect(buttons).toContain("Choose export folder");
  });

  it.each(["Executive PDF", "Executive reel bundle", "Pitch pack", "Compliance pack", "RFQ pack", "Export bundle", "Voice summary"])(
    "still renders the %s action",
    (label) => {
      expect(findAll(page, (x) => x.tag === "button").map(text)).toContain(label);
    },
  );

  it("still has all seven tabs in view, on Overview", () => {
    const tabs = findAll(page, (x) => x.attrs.role === "tab");
    expect(tabs.map(visibleText)).toEqual(["Verdict", "Overview", "Scorecard", "Evidence", "Scenarios", "Images & files", "Exports"]);
    expect(tabs.find((t) => t.attrs["aria-selected"] === "true") && visibleText(tabs[1])).toBe("Overview");
  });

  it.each([
    "Decision snapshot",
    "Executive summary",
    "Executive brief",
    "Competitive intelligence",
    "Constraint gates",
    "Scenario analysis",
    "Hiring plan & burn",
    "Assumptions",
    "Risk signals",
    "Prototype plan",
    "3D generation",
  ])("still names the %s section without opening anything", (heading) => {
    expect(visibleText(page)).toContain(heading);
  });
});
