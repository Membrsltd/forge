// Item 6: the prototype workshop opens on a short project summary, says
// where everything lives, folds its long text, and keeps one heading order.
import { describe, expect, it } from "@jest/globals";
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

const noop = () => undefined;
const report = fixtureReport as unknown as WorkshopReport;
const project: WorkshopProject = {
  id: fixtureReport.projectId,
  name: "Solar vaccine cooler",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: null,
  lastRunAt: "2026-12-10T14:30:00.000Z",
};
const parsedIdea: WorkshopParsedIdea = {
  title: "Solar vaccine cooler",
  summary:
    "A solar-assisted vaccine cooler that holds 2–8 °C for clinics without reliable power. It logs each vial's temperature for the pharmacy.",
  constraints: ["Hold 2–8 °C for 72 hours at 43 °C ambient", "Under 8 kg when full"],
  assumptions: ["Clinics open the box at most six times a day"],
  targetUsers: ["Rural clinic nurses"],
  environment: ["43 °C ambient, dusty roads"],
  risks: ["Vacuum panels can be punctured"],
  updatedAt: "2026-12-10T14:20:00.000Z",
};
const jobs: WorkshopJob[] = [
  { id: "job-2", projectId: project.id, status: "completed", startedAt: "2026-12-10T14:25:00.000Z", endedAt: "2026-12-10T14:30:00.000Z" },
  { id: "job-1", projectId: project.id, status: "failed", startedAt: "2026-12-09T10:00:00.000Z", endedAt: "2026-12-09T10:02:00.000Z" },
];
const evidence = [
  {
    id: "snap-1",
    projectId: project.id,
    createdAt: "2026-12-10T14:26:00.000Z",
    hits: [{ id: "h1", title: "WHO PQS E004 cold box spec", snippet: "Cold boxes must hold 2–8 °C for at least 72 hours at 43 °C.", url: "https://example.org/pqs", score: 0.82 }],
  },
];

const workshop = (r: WorkshopReport | null = report) =>
  render(
    <ProjectDetails
      project={project}
      onBack={noop}
      onOpenWizard={noop}
      onRunAnalysis={noop}
      onRunSimulation={noop}
      onViewReport={noop}
      onProjectUpdated={noop}
      initialData={{ report: r, parsedIdea, jobs, evidence: evidence as never }}
    />,
  );

const flatten = (root: El): El[] => [root, ...root.children.filter((c): c is El => typeof c !== "string").flatMap(flatten)];
const card = (root: El) => findAll(root, (x) => hasClass(x, "summary-card"))[0];

/** The text is in the page, inside a closed shared Details, and not on screen. */
const folded = (root: El, snippet: string) => {
  expect(text(root)).toContain(snippet);
  expect(visibleText(root)).not.toContain(snippet);
  const holder = findAll(root, (x) => x.tag === "details").find((d) => text(d).includes(snippet));
  expect(holder).toBeDefined();
  expect(hasClass(holder!, "fold")).toBe(true);
  expect(holder!.attrs.open).toBeUndefined();
};

describe("the workshop opens on a short project summary", () => {
  const page = workshop();

  it("has a summary card before any Details and before the workshop panels", () => {
    const all = flatten(page);
    const at = all.findIndex((x) => hasClass(x, "summary-card"));
    expect(at).toBeGreaterThan(-1);
    const inCard = new Set(flatten(all[at]!));
    const firstFold = all.findIndex((x) => x.tag === "details" && !inCard.has(x));
    expect(firstFold).toBeGreaterThan(at);
    const workspace = all.findIndex((x) => x.attrs.id === "section-workspace");
    expect(workspace).toBeGreaterThan(at);
  });

  it("names the idea and says it in one line", () => {
    const summary = visibleText(card(page)!);
    expect(summary).toContain("Solar vaccine cooler");
    expect(summary).toContain("A solar-assisted vaccine cooler that holds 2–8 °C for clinics without reliable power.");
    expect(summary).not.toContain("It logs each vial's temperature");
  });

  it("gives the verdict and the key numbers", () => {
    const summary = visibleText(card(page)!);
    expect(summary).toMatch(/Hold/);
    expect(summary).toContain("Promising, but resolve the open risks first");
    expect(summary).toMatch(/Overall score 61\/100/);
    expect(summary).toMatch(/Runs 2/);
  });

  it("offers exactly one next action", () => {
    const buttons = findAll(card(page)!, (x) => x.tag === "button").filter((b) => !flatten(b).some((y) => y.tag === "details"));
    const outsideFolds = buttons.filter((b) => !findAll(card(page)!, (x) => x.tag === "details").some((d) => flatten(d).includes(b)));
    expect(outsideFolds.map(text)).toHaveLength(1);
  });

  it("asks for an analysis first when there is no report yet", () => {
    const fresh = workshop(null);
    const summary = visibleText(card(fresh)!);
    expect(summary).toMatch(/Not analysed/);
    expect(findAll(card(fresh)!, (x) => x.tag === "button").map(text)).toContain("Check feasibility");
  });
});

describe("the verdict follows the shared rule", () => {
  // Go from 78 and Hold from 55, as on the result page and the report; the
  // workshop used Go from 75 with Yes/Maybe/No.
  const at77 = workshop({
    ...report,
    payload: { ...report.payload, decision: undefined, scorecard: { ...report.payload.scorecard, overall: 77 } },
  } as WorkshopReport);

  it("calls 77 with no recorded verdict Hold, not Go or Yes", () => {
    expect(visibleText(card(at77)!)).toMatch(/\bHold\b/);
    const hero = findAll(at77, (x) => hasClass(x, "details__verdict"))[0]!;
    expect(visibleText(hero)).toMatch(/\bHold\b/);
    expect(visibleText(hero)).not.toMatch(/\b(Yes|Go)\b/);
  });
});

describe("a section nav says where everything lives", () => {
  const page = workshop();
  const nav = findAll(page, (x) => x.tag === "nav" && hasClass(x, "details__sections"))[0];

  it("is near the top, right after the summary", () => {
    expect(nav).toBeDefined();
    const all = flatten(page);
    expect(all.indexOf(nav!)).toBeGreaterThan(all.findIndex((x) => hasClass(x, "summary-card")));
    expect(all.indexOf(nav!)).toBeLessThan(all.findIndex((x) => x.attrs.id === "section-workspace"));
    expect(nav!.attrs["aria-label"] ?? nav!.attrs["aria-labelledby"]).toBeTruthy();
  });

  it("lists every panel, each with a way to get there", () => {
    const items = findAll(nav!, (x) => x.tag === "li");
    const labels = items.map((li) => text(li));
    for (const panel of ["Idea brief", "Analysis", "Report", "Workshop", "Redesign", "Survival", "Evidence", "Run history", "Advanced settings"]) {
      const item = items.find((li, i) => labels[i]!.startsWith(panel));
      expect(item).toBeDefined();
      expect(findAll(item!, (x) => x.tag === "button" || x.tag === "a").length).toBeGreaterThan(0);
    }
  });

  it("points in-page entries at sections that exist", () => {
    for (const id of ["section-parsed", "section-report", "section-build-mode", "section-evidence", "section-runs", "section-config"]) {
      expect(findAll(page, (x) => x.attrs.id === id)).toHaveLength(1);
    }
  });
});

describe("the long text is folded away", () => {
  const page = workshop();

  it("folds the idea brief", () => {
    folded(page, "It logs each vial's temperature for the pharmacy.");
    folded(page, "Hold 2–8 °C for 72 hours at 43 °C ambient");
  });

  it("folds the verdict's reasoning", () => {
    folded(page, "Every part exists today, but the hold time falls short of 72 hours");
  });

  it("folds the run history and the evidence", () => {
    const runs = findAll(page, (x) => x.attrs.id === "section-runs")[0]!;
    expect(findAll(runs, (x) => x.tag === "details" && hasClass(x, "fold")).length).toBeGreaterThan(0);
    expect(visibleText(runs)).not.toMatch(/failed/);
    folded(page, "WHO PQS E004 cold box spec");
  });

  it("shows far less at once", () => {
    expect(visibleText(page).split(/\s+/).length).toBeLessThan(700);
  });
});

describe("one heading order", () => {
  const page = workshop();
  const headings = findAll(page, (x) => /^h[1-6]$/.test(x.tag)).map((h) => ({ level: Number(h.tag[1]), text: text(h) }));

  it("starts with the page's one h1", () => {
    expect(headings[0]!.level).toBe(1);
    expect(headings.filter((h) => h.level === 1)).toHaveLength(1);
  });

  it("never skips a level", () => {
    headings.forEach((h, i) => {
      if (i > 0) expect({ heading: h.text, level: h.level }).toEqual({ heading: h.text, level: Math.min(h.level, headings[i - 1]!.level + 1) });
    });
  });

  it("gives every main section an h2", () => {
    for (const id of ["section-build-mode", "section-overview", "section-rename", "section-config", "section-parsed", "section-report", "section-evidence", "section-runs"]) {
      const section = findAll(page, (x) => x.attrs.id === id)[0]!;
      expect(findAll(section, (x) => /^h[1-6]$/.test(x.tag))[0]?.tag).toBe("h2");
    }
  });
});
