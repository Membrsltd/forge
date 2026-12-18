// The review of abcf05a: UX-15 must name every filled (primary) button the
// workshop shows, and the Method section must not call 04a older than the
// UX-06 fix now that it has been re-taken.
import { describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { ProjectDetails, type WorkshopProject, type WorkshopReport } from "../src/features/projects/ProjectDetails";
import { findAll, hasClass, render, text } from "./html";
import { report } from "./fixtures/report";

const ROOT = path.join(__dirname, "../../..");
const review = fs.readFileSync(path.join(ROOT, "UX_REVIEW.md"), "utf8");
const noop = () => undefined;
const project: WorkshopProject = {
  id: report.projectId,
  name: "Self-watering planter",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: null,
  lastRunAt: "2026-12-10T14:30:00.000Z",
};

const filledButtons = () => {
  const page = render(
    <ProjectDetails
      project={project}
      onBack={noop}
      onOpenWizard={noop}
      onRunAnalysis={noop}
      onRunSimulation={noop}
      onViewReport={noop}
      onProjectUpdated={noop}
      initialData={{ report: report as unknown as WorkshopReport, parsedIdea: null, jobs: [], evidence: [] }}
    />,
  );
  return findAll(page, (x) => x.tag === "button" && (hasClass(x, "primary") || hasClass(x, "btn--primary"))).map((b) =>
    text(b).trim(),
  );
};

const statusOf = (id: string) => {
  const line = review.split("\n").find((l) => l.startsWith(`| ${id} |`)) ?? "";
  const cells = line.split("|").map((c) => c.trim());
  return cells[cells.length - 2] ?? "";
};

describe("UX-15: the workshop's filled buttons", () => {
  it("names every filled button the workshop shows, and stays Deferred", () => {
    const shown = filledButtons();
    expect(shown).toContain("Save name");
    const status = statusOf("UX-15");
    expect(status).toMatch(/^Deferred: /);
    expect(shown.filter((label) => !status.includes(`"${label}"`))).toEqual([]);
    const words = ["no", "one", "two", "three", "four", "five", "six"];
    expect(status).toContain(`${words[shown.length]} filled buttons are still visible`);
  });
});

describe("Method section", () => {
  it("does not say 04a predates the UX-06 fix", () => {
    const method = review.slice(review.indexOf("## Method"), review.indexOf("## Journeys"));
    expect(method.replace(/\s+/g, " ")).not.toMatch(/04a-progress-transition\.png`? (is|was) from before the UX-06 fix/i);
  });
});
