#!/usr/bin/env node
// Checks QA_FINDINGS.md against the repo, and the test folder for disabled tests.
//
// Entries: every heading "## QA-NNN: ..." or "### QA-NNN: ..." starts one; it
// runs to the next heading of level 1 to 3. IDs must be unique. Each entry must
// have these fields, as bullets at the start of a line ("- **Label:** ..."):
//   Area, Severity, Status, Repro, Expected, Actual, Regression test
// (the ID is the heading's). A label may carry a note in brackets, as in
// "Repro (before the fix):" or "Regression tests (ipc-bridge.test.ts):".
//   - Severity starts with low, medium, high or critical (or "low to medium").
//   - Status starts with "fixed" or "open".
//   - Regression test names one or more tests, each written as
//       `apps/desktop-main/src/__tests__/<file>.test.ts` › "<test name>"
//     where a name may be "<describe> › <test>". The file must exist, and each
//     part of the name must appear in it, exactly, as the title of a describe,
//     it or test.
//
// Open entries: the document must say how open findings are pinned, with a
// line "**Open findings are pinned with:** it.failing" (or "a plain failing
// test"). With it.failing, each test an open entry names must be declared with
// it.failing or test.failing, with a comment naming the entry's ID in the lines
// just above it. A name counts only where a test or describe declares it as
// its title, not where the same words are an argument or a message, a
// comment or a string; and a name "describe › test" must be a test inside that
// describe (outer describes may be left out of the name). A fixed
// entry's tests must be ordinary tests, not it.failing.
//
// Review notes: bullets under "Open ..." and "Observations ..." headings carry
// no number. They are counted in the summary, not audited.
//
// Disabled tests: no .skip, .only or .todo on it, test or describe, and no
// xit, xtest or xdescribe, anywhere in apps/desktop-main/src/__tests__.
//
// Usage: node scripts/verify-qa-findings.mjs [path/to/QA_FINDINGS.md]
// Prints each problem, then a summary; exits 1 if there was any problem.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const docPath = resolve(process.cwd(), process.argv[2] ?? join(root, "QA_FINDINGS.md"));
const TEST_DIR = join(root, "apps/desktop-main/src/__tests__");
const REQUIRED = ["Area", "Severity", "Status", "Repro", "Expected", "Actual", "Regression test"];
const SEVERITY = /^(low|medium|high|critical)(\s+to\s+(low|medium|high|critical))?\b/i;
const STATUS = /^(fixed|open)\b/i;
const PIN_LINE = /^\*\*Open findings are pinned with:\*\*\s*(it\.failing|a plain failing test)\s*\.?\s*$/m;
const TEST_REF = /`(apps\/[^`]+?\.test\.tsx?)`\s*›\s*"([^"]+)"/g;
const COMMENT_WINDOW = 8;

const problems = [];
const problem = (where, text) => problems.push(`${where}: ${text}`);

if (!existsSync(docPath)) {
  console.error(`QA_FINDINGS.md not found at ${docPath}`);
  process.exit(1);
}
const lines = readFileSync(docPath, "utf8").split(/\r?\n/);

/* ---- how open findings are pinned ---- */
const pinMatch = PIN_LINE.exec(lines.join("\n"));
const pinning = pinMatch ? pinMatch[1] : null;
if (!pinning) {
  problem("QA_FINDINGS.md", 'no line "**Open findings are pinned with:** it.failing" (or "a plain failing test")');
}

/* ---- entries ---- */
const headingAt = lines.map((line, i) => (/^#{1,3} /.test(line) ? i : -1)).filter((i) => i >= 0);
const entries = [];
for (const [k, start] of headingAt.entries()) {
  const m = /^#{2,3} (QA-\d{3})\b(.*)$/.exec(lines[start]);
  if (!m) continue;
  const end = headingAt[k + 1] ?? lines.length;
  entries.push({ id: m[1], rest: m[2], line: start + 1, body: lines.slice(start + 1, end) });
}

/** A field's text: its bullet and the lines under it, up to the next top-level bullet. */
const fieldsOf = (body) => {
  const fields = new Map();
  let current = null;
  for (const line of body) {
    const m = /^- \*\*([A-Za-z][A-Za-z ]*?)(?:\s*\([^)]*\))?:\*\*\s*(.*)$/.exec(line);
    if (m) {
      const label = m[1].trim().toLowerCase().replace(/^regression tests$/, "regression test");
      current = { label, text: [m[2]] };
      if (!fields.has(label)) fields.set(label, current);
      else current = fields.get(label), current.text.push(m[2]);
      continue;
    }
    if (/^- /.test(line) || /^\S/.test(line)) current = null;
    else if (current) current.text.push(line.trim());
  }
  return new Map([...fields].map(([label, field]) => [label, field.text.join(" ").trim()]));
};

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sources = new Map();
const sourceOf = (file) => {
  if (!sources.has(file)) sources.set(file, existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : null);
  return sources.get(file);
};
/**
 * The source with every comment, and the contents of every string, template
 * and regular expression literal, replaced by spaces of the same length, so
 * positions stay the same. Only what is left is code: a test written in a
 * comment, or the words "it(" inside a string, is not a declaration.
 */
const REGEX_BEFORE = /[(,=:[!&|?{};+\-*%<>~^]$|^$|\b(?:return|typeof|case|do|else|in|of|void|yield|await|delete|throw|new)$/;
const maskOf = (source) => {
  const out = source.split("");
  const blank = (from, to) => {
    for (let k = from; k < to; k += 1) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  let lastCode = "";
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== c && !(c !== "`" && source[j] === "\n")) j += source[j] === "\\" ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
      lastCode = "x";
    } else if (c === "/" && REGEX_BEFORE.test(lastCode.trimEnd())) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && source[j] !== "\n" && (inClass || source[j] !== "/")) {
        if (source[j] === "\\") j += 1;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        j += 1;
      }
      blank(i + 1, j);
      i = j + 1;
      lastCode = "x";
    } else {
      if (!/\s/.test(c)) lastCode = (lastCode + c).slice(-12);
      i += 1;
    }
  }
  return out.join("");
};
/** The index just after the ")" that closes a "(" ending at `at`, in masked code. */
const closeOf = (code, at) => {
  let depth = 1;
  for (let i = at; i < code.length; i += 1) {
    if (code[i] === "(") depth += 1;
    else if (code[i] === ")" && --depth === 0) return i + 1;
  }
  return -1;
};
/** The string literal starting at `at` (after spaces), as written between its quotes, or null. */
const readString = (source, at) => {
  while (/\s/.test(source[at] ?? "")) at += 1;
  const quote = source[at];
  if (quote === undefined || !`"'\``.includes(quote)) return null;
  for (let i = at + 1; i < source.length; i += 1) {
    if (source[i] === "\\") i += 1;
    else if (source[i] === quote) return source.slice(at + 1, i);
  }
  return null;
};
/**
 * Every title a test file declares in its code, with where and how: it("…",
 * test("…", describe("…", it.failing("…", and it.each(…)("…" or
 * describe.each(…)("…". Each has the span of its call, so what it contains
 * (the tests inside a describe) is known.
 */
const CALL = /(?<![.\w$])(it|test|describe)((?:\.(?:only|failing|concurrent|skip))*)(\.each)?\s*\(/g;
const titlesOf = new Map();
const declaredTitles = (source) => {
  if (titlesOf.has(source)) return titlesOf.get(source);
  const code = maskOf(source);
  const found = [];
  CALL.lastIndex = 0;
  for (let m; (m = CALL.exec(code)); ) {
    let open = CALL.lastIndex;
    if (m[3]) {
      const afterTable = closeOf(code, open);
      const next = afterTable === -1 ? null : /^\s*\(/.exec(code.slice(afterTable));
      if (!next) continue;
      open = afterTable + next[0].length;
    }
    const title = readString(source, open);
    const end = closeOf(code, open);
    if (title !== null && end !== -1) {
      found.push({ title, at: m.index, end, kind: m[1], failing: /\.failing\b/.test(m[2]) });
    }
  }
  titlesOf.set(source, found);
  return found;
};
/** The describes a declaration sits in, outermost first. */
const ancestorsOf = (all, declaration) =>
  all
    .filter((d) => d.kind === "describe" && d.at < declaration.at && declaration.end <= d.end)
    .sort((a, b) => a.at - b.at);
/**
 * The declarations a name "outer › … › title" refers to: the title, inside
 * describes with the earlier parts, in that order. Outer describes may be left
 * out of the name, but each one named must really contain the next.
 */
const resolvePath = (source, parts) => {
  const all = declaredTitles(source);
  return all
    .filter((d) => d.title === parts.at(-1))
    .filter((d) => {
      const outer = ancestorsOf(all, d).map((a) => a.title);
      let k = 0;
      for (const title of outer) if (k < parts.length - 1 && title === parts[k]) k += 1;
      return k === parts.length - 1;
    });
};
const declarations = (source, title) => declaredTitles(source).filter((d) => d.title === title);

const seen = new Map();
for (const entry of entries) {
  const where = `${entry.id} (line ${entry.line})`;
  if (!/^: \S/.test(entry.rest)) problem(where, `heading must read "${entry.id}: <title>"`);
  if (seen.has(entry.id)) problem(where, `duplicate id, also at line ${seen.get(entry.id)}`);
  seen.set(entry.id, entry.line);

  const fields = fieldsOf(entry.body);
  for (const label of REQUIRED) {
    const value = fields.get(label.toLowerCase());
    if (value === undefined) problem(where, `missing field "${label}"`);
    else if (!value) problem(where, `field "${label}" is empty`);
  }
  const severity = fields.get("severity");
  if (severity && !SEVERITY.test(severity)) problem(where, `severity must start with low, medium, high or critical, not "${severity.slice(0, 40)}"`);
  const status = fields.get("status");
  const statusWord = status && STATUS.exec(status)?.[1].toLowerCase();
  if (status && !statusWord) problem(where, `status must start with "fixed" or "open", not "${status.slice(0, 40)}"`);

  const tests = fields.get("regression test");
  if (tests === undefined) continue;
  const refs = [...tests.matchAll(TEST_REF)];
  if (refs.length === 0) {
    problem(where, 'regression test names no test as `apps/desktop-main/src/__tests__/<file>` › "<name>"');
    continue;
  }
  for (const [, file, name] of refs) {
    const source = sourceOf(file);
    if (source === null) {
      problem(where, `test file not found: ${file}`);
      continue;
    }
    const parts = name.split(" › ").map((part) => part.trim());
    const missing = parts.filter((part) => declarations(source, part).length === 0);
    for (const part of missing) problem(where, `no describe, it or test titled "${part}" in ${file}`);
    if (missing.length > 0) continue;
    const lastAt = resolvePath(source, parts);
    if (lastAt.length === 0) {
      problem(where, `"${parts.at(-1)}" in ${file} is not nested as named: ${parts.slice(0, -1).map((p) => `"${p}"`).join(" › ")}`);
      continue;
    }
    if (!statusWord) continue;
    const isFailing = lastAt.some((d) => d.failing);
    if (statusWord === "fixed" && isFailing) problem(where, `fixed, but "${parts.at(-1)}" in ${file} is still it.failing`);
    if (statusWord === "open" && pinning === "it.failing") {
      if (!isFailing) problem(where, `open, but "${parts.at(-1)}" in ${file} is not declared with it.failing`);
      const linked = lastAt.some(({ at }) => {
        const lineNo = source.slice(0, at).split("\n").length;
        const above = source.split("\n").slice(Math.max(0, lineNo - 1 - COMMENT_WINDOW), lineNo - 1);
        return above.some((line) => /^\s*(\/\/|\*|\/\*)/.test(line) && line.includes(entry.id));
      });
      if (!linked) problem(where, `open, but no comment naming ${entry.id} just above "${parts.at(-1)}" in ${file}`);
    }
  }
}
if (entries.length === 0) problem("QA_FINDINGS.md", "no QA-NNN entries found");

// Review notes without a number, under "Open ..." or "... observations ..."
// headings: counted so the summary shows them, not audited.
// A bullet that says "now QA-NNN" or "fixed later: QA-NNN" points to its
// entry; the rest are kept notes.
let notes = 0;
let pointers = 0;
for (const [k, start] of headingAt.entries()) {
  if (!/^#{2,3} (Open\b|(More )?Observations\b)/i.test(lines[start])) continue;
  const end = headingAt[k + 1] ?? lines.length;
  let bullet = null;
  const close = () => {
    if (bullet === null) return;
    if (/\b(?:now|fixed later:) QA-\d{3}\b/i.test(bullet)) pointers += 1;
    else notes += 1;
    bullet = null;
  };
  for (const line of lines.slice(start + 1, end)) {
    if (/^- /.test(line)) {
      close();
      bullet = line;
    } else if (bullet !== null && /^\s+\S/.test(line)) bullet += ` ${line.trim()}`;
    else close();
  }
  close();
}

/* ---- disabled tests ---- */
const DISABLED = /\b(?:it|test|describe)\.(?:skip|only|todo)\b|\bx(?:it|test|describe)\b/;
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : /\.(?:[cm]?[jt]sx?)$/.test(name) ? [full] : [];
  });
let filesScanned = 0;
for (const file of walk(TEST_DIR)) {
  filesScanned += 1;
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    const m = DISABLED.exec(line);
    if (m) problem(`${relative(root, file)}:${i + 1}`, `disabled test (${m[0]}): ${line.trim().slice(0, 100)}`);
  });
}

/* ---- report ---- */
for (const text of problems) console.log(`FAIL ${text}`);
const open = entries.filter((entry) => /^open\b/i.test(fieldsOf(entry.body).get("status") ?? "")).map((entry) => entry.id);
console.log(
  `${problems.length === 0 ? "OK" : `${problems.length} problem(s)`}: ${entries.length} QA entries; open: ${open.join(", ") || "-"}; ` +
    `open findings pinned with: ${pinning ?? "(not stated)"}; ${notes} review notes kept as notes (not audited), ${pointers} pointing to their entries; ${filesScanned} test files scanned for .skip/.only/.todo/xit/xdescribe`
);
process.exit(problems.length === 0 ? 0 : 1);
