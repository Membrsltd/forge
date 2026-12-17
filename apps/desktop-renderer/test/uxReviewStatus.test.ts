// UX_REVIEW.md is closed: every problem row says "Fixed" or
// "Deferred: <reason>", and links a screenshot in docs/ux-review/after that
// exists. No two after screenshots are the same image. UX-04: the brief's
// optional fields use neutral examples, not ones about a single idea.
import { describe, expect, it } from "@jest/globals";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { OPTIONAL_FIELDS } from "../src/features/idea-wizard/IdeaBrief";

const ROOT = path.join(__dirname, "../../..");
const AFTER = path.join(ROOT, "docs/ux-review/after");
const review = fs.readFileSync(path.join(ROOT, "UX_REVIEW.md"), "utf8");
const rows = review
  .split("\n")
  .filter((line) => /^\| UX-\d+ \|/.test(line))
  .map((line) => {
    const cells = line.split("|").map((c) => c.trim());
    return { id: cells[1], status: cells[cells.length - 2] };
  });

describe("UX_REVIEW.md rows", () => {
  it("lists all 26 problems", () => {
    // UX-25 (the workshop's Export PDF in the browser) was found in the review of 9835623,
    // UX-26 (the PDF packs in the browser) in the review of d67dda4.
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 26 }, (_, i) => `UX-${String(i + 1).padStart(2, "0")}`));
  });

  it.each(rows.map((r) => [r.id, r.status]))("%s says Fixed or Deferred: <reason>", (_id, status) => {
    expect(status).toMatch(/^(Fixed(: \S.*)?|Deferred: \S.{30,})$/);
    expect(status).not.toMatch(/accepted exception|^fixed/);
  });

  it.each(rows.map((r) => [r.id, r.status]))("%s links an after screenshot that exists", (_id, status) => {
    const links = [...status.matchAll(/after\/([\w.-]+\.png)/g)].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(0);
    for (const file of links) expect(fs.existsSync(path.join(AFTER, file))).toBe(true);
  });

  it("has no open or todo status", () => {
    expect(review).not.toMatch(/\| *(open|todo) *\|/i);
  });
});

describe("docs/ux-review/after", () => {
  const shots = fs.readdirSync(AFTER).filter((f) => f.endsWith(".png"));
  it("keeps the 17 names from before/", () => {
    const before = fs.readdirSync(path.join(ROOT, "docs/ux-review/before")).filter((f) => f.endsWith(".png"));
    expect(before.filter((f) => !shots.includes(f) && f !== "04a-progress-transition.png")).toEqual([]);
  });
  it("has no two byte-identical screenshots", () => {
    const byHash = new Map<string, string[]>();
    for (const f of shots) {
      const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(AFTER, f))).digest("hex");
      byHash.set(hash, [...(byHash.get(hash) ?? []), f]);
    }
    expect([...byHash.values()].filter((names) => names.length > 1)).toEqual([]);
  });
});

describe("UX-04: the brief's optional fields", () => {
  it.each(OPTIONAL_FIELDS.map((f) => [f.label, f.placeholder]))("%s has a neutral example", (_label, placeholder) => {
    expect(placeholder).toMatch(/^e\.g\. /);
    // Words from one particular idea read as wrong next to any other idea.
    expect(placeholder).not.toMatch(/cyclist|ride in the dark|coin cell|pressure sensor|planter|herb|glove/i);
  });
});
