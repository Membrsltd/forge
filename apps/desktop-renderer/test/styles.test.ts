import { describe, expect, it } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(__dirname, "..", "src");
const sheets = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sheets(path) : name.endsWith(".css") ? [path] : [];
  });
const all = sheets(SRC);
const read = (path: string) => readFileSync(path, "utf8");

// Each shared component owns one class block, styled only by its own sheet.
const OWNED = [
  { block: "fold", sheet: "features/common/details.css" },
  { block: "summary-card", sheet: "features/common/summary-card.css" },
];

const NEW_SHEETS = [
  "features/common/details.css",
  "features/common/summary-card.css",
  "features/projects/project-result.css",
  "features/projects/candidate-tree.css",
  "features/report/report-viewer.css",
];

describe("shared component styles", () => {
  /*
   * The first Details used the class "disclosure", which theme.css already
   * styled for a button (display: flex, and display: grid on every span).
   * Nothing failed, because the component was not on a page yet; on one it
   * would have set the summary beside the body.
   */
  it.each(OWNED)("only $sheet styles the .$block block", ({ block, sheet }) => {
    const selector = new RegExp(`\\.${block}(?![a-z0-9-])|\\.${block}__`);
    const others = all
      .filter((path) => relative(SRC, path) !== sheet)
      .filter((path) => {
        // Descendant rules from a page sheet (".result .fold") adjust spacing
        // around the block; a rule that starts with the block restyles it.
        return read(path)
          .split("}")
          .map((rule) => rule.split("{")[0])
          .flatMap((selectors) => selectors.split(","))
          .some((one) => selector.test(one.trim().split(/\s+/)[0] ?? ""));
      })
      .map((path) => relative(SRC, path));
    expect(others).toEqual([]);
  });

  it.each(NEW_SHEETS)("%s uses only tokens that are defined", (sheet) => {
    const defined = new Set(
      ["design/tokens.css", "design/theme.css"].flatMap((f) =>
        [...read(join(SRC, f)).matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
      ),
    );
    const used = [...read(join(SRC, sheet)).matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((name) => !defined.has(name))).toEqual([]);
  });
});
