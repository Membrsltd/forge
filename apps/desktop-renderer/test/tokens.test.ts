import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { space, spaceAlias, text, textRole } from "../src/design/tokens";

// Every token the TypeScript map hands out must exist in tokens.css, or a
// component would silently get an unset custom property.
const css = readFileSync(join(__dirname, "../src/design/tokens.css"), "utf8");
const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const varName = (ref: string) => /^var\((--[a-z0-9-]+)\)$/.exec(ref)?.[1];

describe("design tokens", () => {
  it("spacing scale and its named aliases are all defined in tokens.css", () => {
    for (const ref of [...Object.values(space), ...Object.values(spaceAlias)]) {
      expect(defined.has(varName(ref) ?? ref)).toBe(true);
    }
    expect(Object.keys(spaceAlias)).toEqual(
      expect.arrayContaining(["xs", "sm", "md", "lg", "xl", "section"])
    );
  });

  it("type scale and the type roles are all defined in tokens.css", () => {
    for (const ref of Object.values(text)) expect(defined.has(varName(ref) ?? ref)).toBe(true);
    for (const role of Object.values(textRole)) {
      expect(defined.has(varName(role.size) ?? role.size)).toBe(true);
      expect(defined.has(varName(role.leading) ?? role.leading)).toBe(true);
    }
    expect(Object.keys(textRole)).toEqual(
      expect.arrayContaining(["caption", "body", "lead", "title", "heading", "display"])
    );
  });

  it("aliases point at the numeric scale rather than new raw values", () => {
    const aliasDecl = (name: string) =>
      new RegExp(`${name}\\s*:\\s*var\\(--space-\\d+\\)`).test(css);
    for (const ref of Object.values(spaceAlias)) expect(aliasDecl(varName(ref)!)).toBe(true);
  });
});
