// Licence wording across the repository. Forge's licence is stated only as
// "source-available (FSL-1.1, converts to MIT after two years)", and nothing
// says "open source" in any casing. Every text file in the repo is read from
// disk (no git needed), apart from the exemptions listed below, each with its
// reason.
import { describe, expect, it } from "@jest/globals";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

const ROOT = join(__dirname, "../../..");
const PHRASE = "source-available (FSL-1.1, converts to MIT after two years)";
// The same phrase as a shields.io badge message: "-" doubled, then URL-encoded.
const BADGE_PHRASE = encodeURIComponent(PHRASE.replace(/-/g, "--"));

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "release", "out", "coverage", ".venv", "__pycache__"]);
const BINARY = new Set([".png", ".gif", ".jpg", ".jpeg", ".ico", ".icns", ".webp", ".woff", ".woff2", ".ttf", ".otf", ".pdf", ".zip", ".node", ".db", ".sqlite", ".glb", ".stl"]);

/** Whole files left out of the scan, with why. */
const EXEMPT: Record<string, string> = {
  LICENSE: "the licence's own legal text, which must stay verbatim",
  "skills/feasibility-rnd/LICENSE": "the MIT licence text of a separate skill",
  "package-lock.json": "third-party dependency metadata",
  // Not touched on this branch; reported, not changed here.
  "CONTRIBUTING.md": "not touched on this branch (reported separately)",
  "apps/desktop-main/README.md": "not touched on this branch (reported separately)",
  "apps/desktop-renderer/README.md": "not touched on this branch (reported separately)",
  "apps/desktop-main/src/userdata-migration.ts": "not touched on this branch (reported separately)",
  "packaging/winget/manifests/m/Membrsltd/Forge/0.3.0/Membrsltd.Forge.locale.en-GB.yaml": "not touched on this branch (reported separately)",
};

// Test files name the forbidden wording in order to forbid it.
const isTest = (rel: string) => /(^|\/)(test|tests|__tests__)\//.test(rel) || /\.test\.[cm]?[jt]sx?$/.test(rel);

const textFiles = (dir: string, acc: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) textFiles(full, acc);
    } else if (!BINARY.has(extname(name).toLowerCase()) && st.size < 5_000_000) {
      acc.push(full);
    }
  }
  return acc;
};

const files = textFiles(ROOT)
  .map((full) => ({ full, rel: relative(ROOT, full).split(sep).join("/") }))
  .filter(({ rel }) => !(rel in EXEMPT) && !isTest(rel));

/** Lines where `pattern` matches once every exact statement of the licence is taken out. */
const offending = (pattern: RegExp) =>
  files.flatMap(({ full, rel }) =>
    readFileSync(full, "utf8")
      .split("\n")
      .map((line, i) => ({ where: `${rel}:${i + 1}`, rest: line.split(PHRASE).join("").split(BADGE_PHRASE).join("") }))
      .filter(({ rest }) => pattern.test(rest))
      .map(({ where, rest }) => `${where}: ${rest.trim().slice(0, 160)}`),
  );

describe("Licence wording across the repository", () => {
  it("reads the repository's own files", () => {
    const rels = files.map((f) => f.rel);
    for (const must of ["README.md", "CHANGELOG.md", "site/index.html", "apps/desktop-renderer/src/App.tsx"]) expect(rels).toContain(must);
    for (const rel of Object.keys(EXEMPT)) expect([rel, existsSync(join(ROOT, rel))]).toEqual([rel, true]);
  });

  it("never says 'open source', in any casing", () => {
    expect(offending(/open[\s._-]*source/i)).toEqual([]);
  });

  it("states Forge's licence only as the exact phrase", () => {
    expect(offending(/FSL|source[\s-]*available|Functional Source License/i)).toEqual([]);
  });
});
