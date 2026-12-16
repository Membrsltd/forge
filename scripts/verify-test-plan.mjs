#!/usr/bin/env node
// Checks TEST_PLAN.md against the repo:
//  - at least MIN_ROWS rows whose id is J-<n> or E-<n>, with no duplicate ids
//  - every such row has a "Covered by" cell naming at least one test file
//  - no Covered-by cell says Gap, none or TBD
//  - every test file path named in the plan exists on disk
// Prints each problem (each missing path on its own line) and exits 1 if any;
// otherwise exits 0.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MIN_ROWS = 15;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const planPath = resolve(root, process.argv[2] ?? "TEST_PLAN.md");

if (!existsSync(planPath)) {
  console.error(`TEST_PLAN.md not found at ${planPath}`);
  process.exit(1);
}

const lines = readFileSync(planPath, "utf8").split(/\r?\n/);
const rowRe = /^\|?\s*((?:J|E)-\d+)\s*\|/;
const pathRe = /[A-Za-z0-9_./-]+\.(?:test|spec)\.[cm]?[jt]sx?\b/g;
const forbiddenRe = /\b(gap|none|tbd)\b/i;

const problems = [];
const missing = new Set();
const seen = new Set();
let rows = 0;
let paths = 0;

lines.forEach((line, i) => {
  const m = rowRe.exec(line);
  if (!m) return;
  const id = m[1];
  const where = `line ${i + 1} (${id})`;
  rows += 1;
  if (seen.has(id)) problems.push(`${where}: duplicate id ${id}`);
  seen.add(id);

  const cells = line.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
  const covered = cells.find((c) => /^covered by\s*:/i.test(c));
  if (!covered) {
    problems.push(`${where}: no "Covered by:" cell`);
    return;
  }
  const bad = forbiddenRe.exec(covered);
  if (bad) problems.push(`${where}: Covered-by cell says "${bad[1]}"`);

  const named = covered.match(pathRe) ?? [];
  if (named.length === 0) problems.push(`${where}: Covered-by cell names no test file`);
  for (const p of named) {
    paths += 1;
    if (!existsSync(resolve(root, p))) missing.add(p);
  }
});

if (rows < MIN_ROWS) problems.push(`only ${rows} J-/E- rows; need at least ${MIN_ROWS}`);

for (const p of problems) console.error(p);
for (const p of missing) console.error(`missing: ${p}`);

if (problems.length || missing.size) {
  console.error(`FAIL: ${problems.length} problem(s), ${missing.size} missing path(s)`);
  process.exit(1);
}
console.log(`OK: ${rows} rows (J/E), ${paths} test file references, all present`);
process.exit(0);
