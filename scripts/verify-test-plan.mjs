#!/usr/bin/env node
// Checks TEST_PLAN.md against the repo.
//
// Rows: every table row whose first cell is J-NN or E-NN (two digits or more,
// e.g. J-01, E-07). There must be at least MIN_ROWS of them, with no duplicate
// IDs, and each must have five cells:
//   ID | Priority (P0, P1 or P2) | Scenario | Edge cases | Covered by
// The last cell starts "Covered by:" and either names one or more test files
// or is exactly "Covered by: Gap" (nothing covers it yet). "none" and "TBD"
// are rejected there.
//
// Paths: every apps/desktop-main/src/__tests__/*.test.ts path named anywhere
// in the file, not only in Covered-by cells, must exist on disk.
//
// Prints each problem and each missing path, then the Gap rows; exits 1 if
// there was any problem or missing path, otherwise 0.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MIN_ROWS = 15;
const PRIORITIES = new Set(["P0", "P1", "P2"]);
const TEST_DIR = "apps/desktop-main/src/__tests__/";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const planPath = resolve(root, process.argv[2] ?? "TEST_PLAN.md");

if (!existsSync(planPath)) {
  console.error(`TEST_PLAN.md not found at ${planPath}`);
  process.exit(1);
}

const text = readFileSync(planPath, "utf8");
const lines = text.split(/\r?\n/);
const rowRe = /^\|?\s*((?:J|E)-\d+)\s*\|/;
const idRe = /^(?:J|E)-\d{2,}$/;
const anyTestFileRe = /[A-Za-z0-9_./-]+\.(?:test|spec)\.[cm]?[jt]sx?\b/g;
const planPathRe = /apps\/desktop-main\/src\/__tests__\/[A-Za-z0-9_./-]+?\.test\.ts\b/g;
const forbiddenRe = /\b(none|tbd)\b/i;
const gapRe = /^covered by\s*:\s*gap\s*$/i;

const problems = [];
const gaps = [];
const seen = new Set();
let rows = 0;

lines.forEach((line, i) => {
  const m = rowRe.exec(line);
  if (!m) return;
  const id = m[1];
  const where = `line ${i + 1} (${id})`;
  rows += 1;

  if (!idRe.test(id)) problems.push(`${where}: ID must look like J-01 or E-07`);
  if (seen.has(id)) problems.push(`${where}: duplicate id ${id}`);
  seen.add(id);

  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  if (cells.length !== 5) {
    problems.push(`${where}: expected 5 cells (ID | Priority | Scenario | Edge cases | Covered by), found ${cells.length}`);
    return;
  }
  const [, priority, scenario, edgeCases, covered] = cells;
  if (!PRIORITIES.has(priority)) problems.push(`${where}: priority "${priority}" is not P0, P1 or P2`);
  if (!scenario) problems.push(`${where}: empty scenario`);
  if (!edgeCases) problems.push(`${where}: empty edge cases`);

  if (!/^covered by\s*:/i.test(covered)) {
    problems.push(`${where}: last cell must start "Covered by:"`);
    return;
  }
  const bad = forbiddenRe.exec(covered);
  if (bad) problems.push(`${where}: Covered-by cell says "${bad[1]}"`);

  if (gapRe.test(covered)) {
    gaps.push(id);
    return;
  }
  const named = covered.match(anyTestFileRe) ?? [];
  if (named.length === 0) problems.push(`${where}: Covered-by cell names no test file and is not "Gap"`);
  for (const p of named) {
    if (!p.startsWith(TEST_DIR)) problems.push(`${where}: ${p} is not under ${TEST_DIR}`);
  }
});

if (rows < MIN_ROWS) problems.push(`only ${rows} J-/E- rows; need at least ${MIN_ROWS}`);

// Every test path named anywhere in the file, prose included.
const named = [...new Set(text.match(planPathRe) ?? [])];
const missing = named.filter((p) => !existsSync(resolve(root, p)));

for (const p of problems) console.error(p);
for (const p of missing) console.error(`missing: ${p}`);
const gapLine = `Gap rows (${gaps.length}): ${gaps.length ? gaps.join(", ") : "-"}`;

if (problems.length || missing.length) {
  console.error(`FAIL: ${problems.length} problem(s), ${missing.length} missing path(s)`);
  console.error(gapLine);
  process.exit(1);
}
console.log(`OK: ${rows} rows (J/E), ${named.length} test files named, all present`);
console.log(gapLine);
process.exit(0);
