import { describe, expect, it } from "@jest/globals";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Details } from "../src/features/common/Details";

// Parse the rendered markup into a DOM-like tree we can query without a
// browser environment: a tiny parser is enough for the flat markup Details emits.
type Node = { tag: string; attrs: Record<string, string>; children: Array<Node | string> };

const parse = (html: string): Node => {
  const root: Node = { tag: "#root", attrs: {}, children: [] };
  const stack: Node[] = [root];
  const re = /<\/?([a-z0-9-]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[3] !== undefined) {
      top.children.push(m[3]);
    } else if (m[0].startsWith("</")) {
      stack.pop();
    } else {
      const attrs: Record<string, string> = {};
      for (const a of m[2].matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) attrs[a[1]] = a[2] ?? "";
      const node: Node = { tag: m[1].toLowerCase(), attrs, children: [] };
      top.children.push(node);
      if (!m[0].endsWith("/>")) stack.push(node);
    }
  }
  return root;
};

const elements = (n: Node): Node[] => n.children.filter((c): c is Node => typeof c !== "string");
const text = (n: Node): string =>
  n.children.map((c) => (typeof c === "string" ? c : text(c))).join("");
const find = (n: Node, pred: (x: Node) => boolean): Node | undefined => {
  for (const c of elements(n)) {
    if (pred(c)) return c;
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return undefined;
};

const render = (el: React.ReactElement) => elements(parse(renderToStaticMarkup(el)))[0];

describe("Details", () => {
  const sample = (
    <Details label="How this was calculated" hint="5 scores, 20,000 trials">
      <p>requirement satisfaction 20.3 / 45</p>
    </Details>
  );

  it("uses a native details element so the browser handles keyboard and screen readers", () => {
    const root = render(sample);
    expect(root.tag).toBe("details");
    const first = elements(root)[0];
    expect(first.tag).toBe("summary");
  });

  it("is collapsed by default", () => {
    const root = render(sample);
    expect(root.attrs).not.toHaveProperty("open");
  });

  it("can start open when asked", () => {
    const root = render(
      <Details label="Advanced settings" hint="Provider, models" defaultOpen>
        <p>body</p>
      </Details>
    );
    expect(root.attrs).toHaveProperty("open");
  });

  it("keeps the summary in the tab order (no tabindex override, no hidden toggle)", () => {
    const summary = elements(render(sample))[0];
    expect(summary.attrs).not.toHaveProperty("tabindex");
    expect(summary.attrs).not.toHaveProperty("aria-hidden");
  });

  it("shows the label and a short hint of what is inside, in the summary", () => {
    const summary = elements(render(sample))[0];
    const label = find(summary, (n) => (n.attrs.class ?? "").split(" ").includes("disclosure__label"));
    const hint = find(summary, (n) => (n.attrs.class ?? "").split(" ").includes("disclosure__hint"));
    expect(label && text(label)).toBe("How this was calculated");
    expect(hint && text(hint)).toBe("5 scores, 20,000 trials");
  });

  it("puts the children in the body, not in the summary", () => {
    const root = render(sample);
    const [summary, body] = elements(root);
    expect(text(summary)).not.toContain("requirement satisfaction");
    expect(body).toBeDefined();
    expect(body.attrs.class).toContain("disclosure__body");
    expect(text(body)).toContain("requirement satisfaction 20.3 / 45");
  });

  it("accepts a rich label and passes a className through", () => {
    const root = render(
      <Details label={<strong>Run logs</strong>} hint="24 entries" className="extra">
        <p>body</p>
      </Details>
    );
    expect(root.attrs.class.split(" ")).toEqual(expect.arrayContaining(["disclosure", "extra"]));
    expect(find(elements(root)[0], (n) => n.tag === "strong")).toBeDefined();
  });
});
