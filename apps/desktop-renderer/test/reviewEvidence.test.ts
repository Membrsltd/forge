// The review of d67dda4: each row's screenshots show what the row says, the
// problem counts match the rows, and the browser's PDF packs are recorded.
// Screenshot text is read from docs/ux-review/after/ocr/<name>.txt, which
// workshopPrintAndMessages.test.tsx ties to the image by its sha256.
import { describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "../../..");
const review = fs.readFileSync(path.join(ROOT, "UX_REVIEW.md"), "utf8");
const lines = review.split("\n");
const flat = (s: string) => s.replace(/\s+/g, " ");

type Row = { id: string; journey: string; severity: string; status: string };
const rows: Row[] = [];
let journey = "";
for (const line of lines) {
  const heading = line.match(/^### (J\d)\./);
  if (heading) journey = heading[1]!;
  if (/^## /.test(line)) journey = "";
  if (/^\| UX-\d+ \|/.test(line)) {
    const cells = line.split("|").map((c) => c.trim());
    rows.push({ id: cells[1]!, journey, severity: cells[5]!, status: cells[cells.length - 2]! });
  }
}
const row = (id: string) => rows.find((r) => r.id === id)!;
const linked = (status: string) => [...status.matchAll(/\]\(docs\/ux-review\/after\/([\w.-]+\.png)\)/g)].map((m) => m[1]!);
const shotText = (file: string) => {
  const saved = path.join(ROOT, "docs/ux-review/after/ocr", file.replace(/\.png$/, ".txt"));
  return fs.existsSync(saved) ? flat(fs.readFileSync(saved, "utf8").split("\n").slice(1).join("\n")) : "";
};
const linkedText = (id: string) => linked(row(id).status).map(shotText).join(" ");

describe("the problem counts match the rows", () => {
  const count = (filter: (r: Row) => boolean) => rows.filter(filter).length;
  const SEVERITIES = ["High", "Medium", "Low"];

  it.each(["J1", "J2", "J3", "J4"])("the %s line counts its rows by severity", (j) => {
    // The count line ("| J4 Export | 4 | 2 | 1 |"), not the journey line ("| J4 | Export | …").
    const line = lines.find((l) => new RegExp(`^\\| ${j} [A-Z][^|]*\\|( \\d+ \\|){3}$`).test(l))!;
    const cells = line.split("|").map((c) => c.trim());
    expect(cells.slice(2, 5).map(Number)).toEqual(SEVERITIES.map((s) => count((r) => r.journey === j && r.severity === s)));
  });

  it("the Total line adds them up", () => {
    const cells = lines.find((l) => l.startsWith("| **Total** "))!.split("|").map((c) => c.trim().replace(/\*/g, ""));
    expect(cells.slice(2, 5).map(Number)).toEqual(SEVERITIES.map((s) => count((r) => r.severity === s)));
  });

  it("every row sits under a journey", () => {
    expect(rows.filter((r) => !r.journey).map((r) => r.id)).toEqual([]);
  });

  it("the introduction gives the same numbers", () => {
    const intro = flat(review.slice(0, review.indexOf("## Method")));
    expect(intro).toContain(
      `It lists ${rows.length} problems (${count((r) => r.severity === "High")} high, ${count((r) => r.severity === "Medium")} medium, ${count((r) => r.severity === "Low")} low).`,
    );
    expect(intro).toContain(
      `${count((r) => r.status.startsWith("Fixed"))} are Fixed and ${count((r) => r.status.startsWith("Deferred"))} are Deferred`,
    );
  });
});

describe("each row's screenshots show what it says", () => {
  it("08-export.png shows the run history's browser wording", () => {
    expect(shotText("08-export.png")).toContain("Print / Save as PDF or Data (JSON)");
  });

  it("UX-05 links a transition frame from the current build", () => {
    expect(linked(row("UX-05").status)).toContain("04a-progress-transition.png");
    expect(shotText("04a-progress-transition.png")).toMatch(/\b24 entries\b/);
  });

  it("UX-19's times are the ones on its screenshots", () => {
    const times = row("UX-19").status.match(/\b\d{1,2}:\d{2} [AP]M\b/g) ?? [];
    expect(times.length).toBeGreaterThanOrEqual(2);
    const text = linkedText("UX-19");
    expect(times.filter((t) => !text.includes(t))).toEqual([]);
  });

  it("UX-22 names the browser's button and links shots that show it", () => {
    expect(row("UX-22").status).toContain("Print / Save as PDF");
    const text = linkedText("UX-22");
    for (const shown of ["Data (JSON)", "Print / Save as PDF", "Run data (JSON)"]) expect(text).toContain(shown);
  });

  it("UX-23 links a shot with the run export it describes", () => {
    // The line under "Run log (PDF)" sits on the selected (dark) card, which
    // tesseract does not read; the labels and the hint above them it does.
    const text = linkedText("UX-23");
    for (const shown of ["Run log (PDF)", "Run data (JSON)", "Print / Save as PDF or Data (JSON)"]) {
      expect(text).toContain(shown);
    }
  });

  it("UX-11 gives a true reason for keeping the score bands line", () => {
    // That line is renderer text, so "left for a later copy pass" is no reason.
    expect(row("UX-11").status).not.toContain("left for a later copy pass");
    expect(row("UX-11").status).toContain("ProjectResult.tsx");
  });
});

describe("UX-26: the PDF packs in the browser", () => {
  it("is recorded under Export as partly fixed, naming each pack and why", () => {
    const r = row("UX-26");
    expect(r).toBeDefined();
    expect(r.journey).toBe("J4");
    expect(r.status).toMatch(/^Deferred: partly fixed\. /);
    for (const pack of ["Executive PDF", "Executive brief with images", "Pitch pack", "Compliance pack", "Business pack", "printToPDF"]) {
      expect(r.status).toContain(pack);
    }
    expect(linked(r.status).length).toBeGreaterThan(0);
  });
});
