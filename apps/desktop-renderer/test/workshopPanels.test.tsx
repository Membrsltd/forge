// Item 6, second round: the workshop groups Redesign, Survival and the
// exports behind labelled folds, is split into readable pieces, and says
// things plainly with the technical names kept in tooltips.
import { describe, expect, it } from "@jest/globals";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import {
  ProjectDetails,
  type WorkshopJob,
  type WorkshopParsedIdea,
  type WorkshopProject,
  type WorkshopReport,
} from "../src/features/projects/ProjectDetails";
import { findAll, hasClass, render, text, visibleText, type El } from "./html";
import { report as fixtureReport } from "./fixtures/report";
import { explorer } from "./fixtures/result";

const noop = () => undefined;
const project: WorkshopProject = {
  id: fixtureReport.projectId,
  name: "Solar vaccine cooler",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: "2026-12-10T14:00:00.000Z",
  lastRunAt: "2026-12-10T14:30:00.000Z",
};
const parsedIdea: WorkshopParsedIdea = {
  title: "Solar vaccine cooler",
  summary: "A solar-assisted vaccine cooler that holds 2–8 °C for clinics without reliable power.",
  constraints: ["Hold 2–8 °C for 72 hours at 43 °C ambient"],
  assumptions: ["Clinics open the box at most six times a day"],
  targetUsers: ["Rural clinic nurses"],
  environment: ["43 °C ambient"],
  risks: ["Vacuum panels can be punctured"],
  updatedAt: "2026-12-10T14:20:00.000Z",
};
const jobs: WorkshopJob[] = [
  { id: "job-1", projectId: project.id, status: "completed", startedAt: "2026-12-10T14:25:00.000Z", endedAt: "2026-12-10T14:30:00.000Z" },
];
// The latest run carries the explorer's stress test and repairs, as a full
// analysis with the lab tools on does.
const withTools = {
  ...fixtureReport,
  payload: { ...fixtureReport.payload, labResults: { explorer } },
} as unknown as WorkshopReport;

const workshop = (r: WorkshopReport | null) =>
  render(
    <ProjectDetails
      project={project}
      onBack={noop}
      onOpenWizard={noop}
      onRunAnalysis={noop}
      onRunSimulation={noop}
      onViewReport={noop}
      onProjectUpdated={noop}
      initialData={{ report: r, parsedIdea, jobs, evidence: [] }}
    />,
  );

const folds = (root: El) => findAll(root, (x) => x.tag === "details" && hasClass(x, "fold"));
const label = (fold: El) => text(findAll(fold, (x) => hasClass(x, "fold__label"))[0]!);
const foldNamed = (root: El, name: RegExp) => folds(root).filter((f) => name.test(label(f)));
const closed = (fold: El) => !("open" in fold.attrs);
const byId = (root: El, id: string) => findAll(root, (x) => x.attrs.id === id)[0];

describe("Redesign and Survival sit on this page, each behind a labelled closed fold", () => {
  const page = workshop(withTools);

  it("puts the stress test in a closed fold that names Survival", () => {
    const [fold, ...rest] = foldNamed(page, /Survival/);
    expect(rest).toHaveLength(0);
    expect(fold).toBeDefined();
    expect(closed(fold!)).toBe(true);
    expect(text(fold!)).toContain("What survives real-world conditions");
    expect(visibleText(page)).not.toContain("What survives real-world conditions");
  });

  it("puts the repairs in a closed fold that names Redesign", () => {
    const [fold, ...rest] = foldNamed(page, /Redesign/);
    expect(rest).toHaveLength(0);
    expect(fold).toBeDefined();
    expect(closed(fold!)).toBe(true);
    expect(findAll(fold!, (x) => hasClass(x, "redesign"))).toHaveLength(1);
    expect(text(fold!)).toContain("Design repairs");
  });

  it("groups both under one section with an h2, that the nav points to", () => {
    const section = byId(page, "section-stress");
    expect(section).toBeDefined();
    expect(findAll(section!, (x) => /^h[1-6]$/.test(x.tag))[0]?.tag).toBe("h2");
    expect(foldNamed(section!, /Survival/)).toHaveLength(1);
    expect(foldNamed(section!, /Redesign/)).toHaveLength(1);
    const nav = findAll(page, (x) => x.tag === "nav" && hasClass(x, "details__sections"))[0]!;
    for (const name of ["Redesign", "Survival"]) {
      const row = findAll(nav, (x) => x.tag === "li").find((li) => text(li).startsWith(name))!;
      expect(text(row)).toMatch(/on this page/);
    }
  });

  it("says so plainly when the latest run has no stress test or repairs", () => {
    const section = byId(workshop(fixtureReport as unknown as WorkshopReport), "section-stress");
    expect(section).toBeDefined();
    expect(visibleText(section!)).toMatch(/No stress test or repairs/);
  });

  it("keeps the heading order with the panels inside", () => {
    const levels = findAll(page, (x) => /^h[1-6]$/.test(x.tag)).map((h) => Number(h.tag[1]));
    expect(levels[0]).toBe(1);
    levels.forEach((level, i) => {
      if (i > 0) expect(level).toBeLessThanOrEqual(levels[i - 1]! + 1);
    });
  });
});

describe("the exports sit behind one labelled closed fold", () => {
  const page = workshop(withTools);
  const EXPORTS = [
    /^Export PDF$/,
    /^Executive PDF$/,
    /^Executive brief with images/,
    /^Prototype pack$/,
    /^Business pack$/,
    /^Export pitch pack$/,
    /^Export compliance pack$/,
    /^Supplier quote pack$/,
    /^Parts list \(CSV\)$/,
    /^Parts list \(JSON\)$/,
  ];

  it("has one closed fold named for exports, holding every export button", () => {
    const [fold, ...rest] = foldNamed(page, /Export/);
    expect(rest).toHaveLength(0);
    expect(fold).toBeDefined();
    expect(closed(fold!)).toBe(true);
    const inside = findAll(fold!, (x) => x.tag === "button").map(text);
    for (const name of EXPORTS) expect({ name: String(name), found: inside.some((t) => name.test(t)) }).toEqual({ name: String(name), found: true });
  });

  it("shows no export button until the fold is opened", () => {
    const shown = visibleText(byId(page, "section-workspace")!);
    for (const name of ["Export PDF", "Executive PDF", "Prototype pack", "Business pack", "Export pitch pack", "Parts list"]) {
      expect(shown).not.toContain(name);
    }
  });
});

describe("the workshop is split into readable pieces", () => {
  const DIR = join(__dirname, "..", "src", "features", "projects");
  const source = readFileSync(join(DIR, "ProjectDetails.tsx"), "utf8");
  const PIECES = ["WorkshopSummary", "WorkshopSectionNav", "WorkshopPanel", "BuildPlanPanel", "SettingsPanel", "StressAndRepairs"];

  it.each(PIECES)("has %s in its own file, exported and rendered by the page", (name) => {
    const file = join(DIR, "workshop", `${name}.tsx`);
    expect(existsSync(file)).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = existsSync(file) ? (require(file) as Record<string, unknown>) : {};
    expect(typeof mod[name]).toBe("function");
    expect(source).toMatch(new RegExp(`from "\\./workshop/${name}"`));
    expect(source).toMatch(new RegExp(`<${name}\\b`));
  });

  it("leaves the page component far shorter", () => {
    expect(source.split("\n").length).toBeLessThan(4000);
  });
});

describe("plain labels, with the technical names in tooltips", () => {
  const page = workshop(withTools);
  const TERMS = ["BOM", "RFQ", "STL", "OpenSCAD", "Trellis"];
  const settings = byId(page, "section-config")!;
  // The provider settings are technical by nature and stay in their fold.
  const outsideSettings = findAll(page, (x) => !findAll(settings, (y) => y === x).length);
  const titles = findAll(page, (x) => typeof x.attrs.title === "string").map((x) => x.attrs.title!);

  it.each(TERMS)("shows %s nowhere on screen", (term) => {
    expect(visibleText(page)).not.toMatch(new RegExp(`\\b${term}\\b`));
  });

  it.each(TERMS)("labels no button or status row with %s, even inside a fold", (term) => {
    const labelled = outsideSettings
      .filter((x) => x.tag === "button" || (x.tag === "span" && x.children.every((c) => typeof c === "string")))
      .map(text)
      .filter((t) => new RegExp(`\\b${term}\\b`).test(t));
    expect(labelled).toEqual([]);
  });

  it.each(TERMS)("keeps %s in a tooltip", (term) => {
    expect(titles.some((t) => new RegExp(`\\b${term}\\b`).test(t))).toBe(true);
  });

  it("drops the other jargon from what is on screen", () => {
    const shown = visibleText(page);
    for (const word of [/\bParsed\b/, /\bparsed\b/, /infographic/i, /\breel\b/i, /\bprovider\b/i, /API settings/]) {
      expect({ word: String(word), shown: word.test(shown) }).toEqual({ word: String(word), shown: false });
    }
  });
});
