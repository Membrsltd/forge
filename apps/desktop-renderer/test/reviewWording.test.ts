// The review of 2570907: UX-10 must place the "Similar monitors" line where
// the result shows it, and the introduction must say which export problems
// are now fixed and which stay Deferred.
import { describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "../../..");
const review = fs.readFileSync(path.join(ROOT, "UX_REVIEW.md"), "utf8");
const lines = review.split("\n");
const flat = (s: string) => s.replace(/\s+/g, " ");

const rows = new Map<string, { journey: string; status: string }>();
let journey = "";
for (const line of lines) {
  const heading = line.match(/^### (J\d)\./);
  if (heading) journey = heading[1]!;
  if (/^## /.test(line)) journey = "";
  if (/^\| UX-\d+ \|/.test(line)) {
    const cells = line.split("|").map((c) => c.trim());
    rows.set(cells[1]!, { journey, status: cells[cells.length - 2]! });
  }
}

describe("UX-10: where the 'Similar monitors' line is", () => {
  const status = rows.get("UX-10")!.status;

  it("stays Deferred: partly fixed", () => {
    expect(status).toMatch(/^Deferred: partly fixed\. /);
  });

  it("names Critical review → Objections and rulings, where the result shows it", () => {
    expect(status).toContain('"Similar monitors are already on sale"');
    expect(status).toContain('"Critical review" → "Objections and rulings"');
    expect(status).not.toMatch(/Similar monitors[^.]*"Does it already exist\?"/);
  });

  it("is an objection the demo's critical review writes in apps/desktop-main", () => {
    const source = fs.readFileSync(path.join(ROOT, "apps/desktop-main/src/analysis-agents.ts"), "utf8");
    expect(source).toMatch(/objections:[\s\S]{0,1500}claim: "Similar monitors are already on sale, so the idea competes on price alone\."/);
  });
});

describe("the introduction's export problem", () => {
  const intro = review.slice(0, review.indexOf("## Method"));
  const bullet = flat(intro.split("\n- ").find((b) => b.startsWith("**Export")) ?? "");
  const ids = (label: RegExp) => (bullet.match(label)?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const fixed = ids(/now fixed \(([^)]*)\)/);
  const deferred = ids(/stay Deferred \(([^)]*)\)/);

  it("no longer says the PDF buttons fail", () => {
    expect(bullet).not.toBe("");
    expect(bullet).not.toContain("The PDF buttons on the result, the report and the workshop fail,");
  });

  it("says which are now fixed, and each of those rows is Fixed", () => {
    expect(fixed.length).toBeGreaterThan(0);
    expect(fixed.filter((id) => !rows.get(id)?.status.startsWith("Fixed"))).toEqual([]);
  });

  it("says which PDF packs stay Deferred, and each of those rows is Deferred", () => {
    expect(deferred).toContain("UX-26");
    expect(deferred.filter((id) => !rows.get(id)?.status.startsWith("Deferred"))).toEqual([]);
  });

  it("accounts for every export row", () => {
    const exportRows = [...rows].filter(([, r]) => r.journey === "J4").map(([id]) => id);
    expect([...fixed, ...deferred].sort()).toEqual(exportRows.sort());
  });
});
