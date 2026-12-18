import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/*
 * The README's lab-pack install lines, pinned.
 *
 * Two things went wrong in the published instructions, and this test fails if
 * either comes back:
 *
 * - The one command people run on every platform has to install into the
 *   interpreter Forge actually uses (Settings > Python, the pythonPath that
 *   probeLabs guesses from), so it must be written as `python -m pip install`
 *   rather than a bare `pip install`. A bare pip on Windows, and on any
 *   machine with several Pythons, installs into whichever interpreter owns
 *   that pip, which is routinely not the one Forge probes.
 * - vina, openbabel and meeko cannot go on that line: AutoDock Vina has no
 *   Windows build, so a Windows reader who runs a combined line gets a
 *   failure partway through and no RDKit either. They belong on their own
 *   Linux/macOS line, with the reason said in words.
 */

const README = readFileSync(resolve(__dirname, "../../../../README.md"), "utf8");

/** The "Optional lab packs" section: from its heading to the next heading of the same or higher level. */
const labPackSection = (): string => {
  const start = README.search(/^#{3}\s+Optional lab packs/m);
  expect(start).toBeGreaterThan(-1);
  const rest = README.slice(start);
  // Past the heading line itself, so its own "###" does not end the section.
  const afterHeading = rest.indexOf("\n") + 1;
  const end = rest.slice(afterHeading).search(/^#{1,3}\s|^---$/m);
  return end === -1 ? rest : rest.slice(0, afterHeading + end);
};

/** Every line inside a fenced code block in `markdown`. */
const fencedLines = (markdown: string): string[] => {
  const lines: string[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence && line.trim()) lines.push(line.trim());
  }
  return lines;
};

const DOCKING_ONLY = ["vina", "openbabel", "meeko"];

describe("README: the lab-pack install commands", () => {
  const section = labPackSection();
  const commands = fencedLines(section);
  const installs = commands.filter((line) => /\bpip install\b/.test(line));

  it("has install commands in the lab-pack section", () => {
    expect(installs.length).toBeGreaterThan(0);
  });

  it("installs rdkit, numpy, sympy and scipy in one command", () => {
    const base = installs.filter((line) => /\brdkit\b/.test(line));
    expect(base).toHaveLength(1);
    for (const pack of ["rdkit", "numpy", "sympy", "scipy"]) {
      expect(base[0]).toMatch(new RegExp(`\\b${pack}\\b`));
    }
  });

  it("targets the interpreter Forge uses: python -m pip install, not a bare pip", () => {
    const base = installs.find((line) => /\brdkit\b/.test(line))!;
    expect(base).toMatch(/\bpython(?:3|\.exe)?\s+-m\s+pip\s+install\b/);
    for (const line of installs) expect(line).not.toMatch(/^\s*pip\s+install\b/);
  });

  it("keeps vina, openbabel and meeko off that command", () => {
    const base = installs.find((line) => /\brdkit\b/.test(line))!;
    for (const pack of DOCKING_ONLY) expect(base).not.toMatch(new RegExp(`\\b${pack}`));
  });

  it("never combines rdkit and vina in one install command, anywhere in the README", () => {
    // Prose and the feature table name both tools in one sentence, which is
    // fine; it is an install command that must not, because such a line fails
    // partway through on Windows.
    for (const line of README.split("\n")) {
      if (!/\bpip\s+install\b/.test(line)) continue;
      if (/\brdkit\b/i.test(line) && /\bvina\b/i.test(line)) {
        throw new Error(`README install command combines rdkit and vina: ${line.trim()}`);
      }
    }
  });

  it("puts vina, openbabel and meeko on their own line(s)", () => {
    const docking = installs.filter((line) => DOCKING_ONLY.some((pack) => new RegExp(`\\b${pack}`).test(line)));
    expect(docking.length).toBeGreaterThan(0);
    for (const pack of DOCKING_ONLY) {
      expect(docking.some((line) => new RegExp(`\\b${pack}`).test(line))).toBe(true);
    }
    // And that line installs into Forge's interpreter too.
    for (const line of docking) expect(line).toMatch(/\bpython(?:3|\.exe)?\s+-m\s+pip\s+install\b/);
  });

  it("says in words that those are Linux and macOS only, and why", () => {
    expect(section).toMatch(/AutoDock Vina has no Windows build/i);
    expect(section).toMatch(/docking is (?:therefore )?Linux(?:\/| and )macOS[- ]only/i);
    // The reason sits next to the command, not paragraphs away in another section.
    const dockingLineIndex = section.split("\n").findIndex((line) => /\bvina\b/.test(line) && /pip install/.test(line));
    const reasonIndex = section.split("\n").findIndex((line) => /AutoDock Vina has no Windows build/i.test(line));
    expect(reasonIndex).toBeGreaterThan(-1);
    expect(Math.abs(reasonIndex - dockingLineIndex)).toBeLessThanOrEqual(6);
  });

  it("points the reader at the setting the command installs into", () => {
    expect(section).toMatch(/pythonPath|Settings\s*(?:>|&gt;|→)\s*Python/i);
  });
});
