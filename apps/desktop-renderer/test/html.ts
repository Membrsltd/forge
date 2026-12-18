// Query rendered markup without a browser environment. renderToStaticMarkup
// emits well-formed HTML, so a small tokenizer is enough to rebuild the tree.
import type React from "react";
import { renderToStaticMarkup } from "react-dom/server";

export type El = { tag: string; attrs: Record<string, string>; children: Array<El | string> };

const decode = (value: string) =>
  value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

export const parse = (html: string): El => {
  const root: El = { tag: "#root", attrs: {}, children: [] };
  const stack: El[] = [root];
  const re = /<\/?([a-z0-9-]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const top = stack[stack.length - 1];
    if (m[3] !== undefined) {
      top.children.push(decode(m[3]));
    } else if (m[0].startsWith("</")) {
      stack.pop();
    } else {
      const attrs: Record<string, string> = {};
      for (const a of m[2].matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) attrs[a[1]] = decode(a[2] ?? "");
      const node: El = { tag: m[1].toLowerCase(), attrs, children: [] };
      top.children.push(node);
      if (!m[0].endsWith("/>")) stack.push(node);
    }
  }
  return root;
};

export const render = (element: React.ReactElement): El => parse(renderToStaticMarkup(element));

export const kids = (n: El): El[] => n.children.filter((c): c is El => typeof c !== "string");

export const hasClass = (n: El, name: string) => (n.attrs.class ?? "").split(/\s+/).includes(name);

export const findAll = (n: El, pred: (x: El) => boolean): El[] =>
  kids(n).flatMap((c) => [...(pred(c) ? [c] : []), ...findAll(c, pred)]);

export const find = (n: El, pred: (x: El) => boolean): El | undefined => findAll(n, pred)[0];

export const byClass = (n: El, name: string) => find(n, (x) => hasClass(x, name));

/** Every word in the subtree, hidden or not. */
export const text = (n: El): string =>
  n.children.map((c) => (typeof c === "string" ? c : ` ${text(c)} `)).join("").replace(/\s+/g, " ").trim();

/**
 * The words a reader sees before opening anything: a closed <details> shows
 * only its <summary>, so everything else inside it is left out.
 */
export const visibleText = (n: El): string =>
  n.children
    .map((c) => {
      if (typeof c === "string") return c;
      if (c.tag === "details" && !("open" in c.attrs)) {
        const summary = kids(c).find((k) => k.tag === "summary");
        return summary ? ` ${visibleText(summary)} ` : " ";
      }
      return ` ${visibleText(c)} `;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();

export const words = (value: string) => value.split(/\s+/).filter(Boolean).length;
