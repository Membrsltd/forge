// Item 6, sweep: every user-facing string on the workshop page, its parts
// and its toasts is in plain words. Technical terms may appear only inside
// Advanced settings or on an element that carries a title tooltip.
import { describe, expect, it } from "@jest/globals";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import ts from "typescript";
import { findAll, render, visibleText } from "./html";

const DIR = join(__dirname, "..", "src", "features", "projects");
const read = (file: string) => readFileSync(join(DIR, file), "utf8");

const ACRONYM = /\b(BOM|RFQ|STL|OpenSCAD|Trellis|CAD|SOP|LLM|TRL|GTM|PCM|SVG|API|OAuth|HUD)\b/;
const WORD = /\b(mesh|infographic|reel|parsed|provider|adapter|latents?|mock)\b/i;
const isJargon = (value: string) => ACRONYM.test(value) || WORD.test(value);

/** Attributes whose value a reader sees. title is the tooltip, so it is allowed. */
const UI_ATTRS = new Set(["label", "hint", "placeholder", "aria-label", "alt"]);
/** Setters and variables that hold a message shown on the page. */
const SETTER = /^set\w*(Message|Error|Warning|Status|Note)$/;
const MESSAGE_VAR = /(Message|Warning|Error)$/;
const UI_KEYS = new Set(["label", "detail", "hint", "message"]);

type Hit = { file: string; line: number; where: string; text: string };

/**
 * Finds the user-facing strings in a source file that use a technical term:
 * JSX text, strings rendered as JSX children or in a reader-facing attribute,
 * toasts (notify), message setters and variables, and label-like fields of
 * object literals that are not handed to a non-UI call. A string on an
 * element with a title attribute is covered by that tooltip.
 */
export const scanSource = (file: string, source: string, exemptSetters: Set<string> = new Set()): Hit[] => {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: Hit[] = [];
  const hasTitle = (node: ts.Node) => {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) {
        const attrs = ts.isJsxElement(p) ? p.openingElement.attributes : p.attributes;
        return attrs.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === "title");
      }
    }
    return false;
  };
  const context = (node: ts.Node): string | null => {
    let child: ts.Node = node;
    let candidate: string | null = null;
    for (let p = node.parent; p; child = p, p = p.parent) {
      if (ts.isJsxExpression(p)) {
        const host = p.parent;
        if (ts.isJsxAttribute(host)) return UI_ATTRS.has(host.name.getText()) ? `attr:${host.name.getText()}` : null;
        return candidate ?? "jsx-child";
      }
      if (ts.isJsxAttribute(p)) return UI_ATTRS.has(p.name.getText()) ? `attr:${p.name.getText()}` : null;
      if (ts.isCallExpression(p) && child !== p.expression) {
        const callee = p.expression.getText();
        if (callee === "notify") return "toast";
        if (SETTER.test(callee)) return exemptSetters.has(callee) ? null : `set:${callee}`;
        // Anything else (window.forge calls, state for tooltips) is data.
        return null;
      }
      if (ts.isPropertyAssignment(p) && child === p.initializer) {
        const key = p.name.getText().replace(/["']/g, "");
        if (!UI_KEYS.has(key)) return null;
        candidate = `prop:${key}`;
        continue;
      }
      if (ts.isBinaryExpression(p)) {
        const op = p.operatorToken.kind;
        if (op === ts.SyntaxKind.EqualsToken && child === p.right) {
          return MESSAGE_VAR.test(p.left.getText()) ? `assign:${p.left.getText()}` : candidate;
        }
        if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return null;
      }
      if (ts.isVariableDeclaration(p) && child === p.initializer) {
        return MESSAGE_VAR.test(p.name.getText()) ? `var:${p.name.getText()}` : candidate;
      }
      if (ts.isElementAccessExpression(p) || ts.isImportDeclaration(p) || ts.isTypeNode(p) || ts.isCaseClause(p)) return null;
      if (ts.isBlock(p) || ts.isSourceFile(p)) return candidate;
    }
    return candidate;
  };
  const visit = (node: ts.Node) => {
    let value: string | null = null;
    if (ts.isJsxText(node)) value = node.getText().trim();
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) value = node.text;
    else if (ts.isTemplateExpression(node)) value = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" … ");
    if (value && isJargon(value)) {
      const where = ts.isJsxText(node) ? "jsx-text" : context(node);
      if (where && !hasTitle(node)) {
        hits.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, where, text: value.replace(/\s+/g, " ") });
      }
    }
    if (ts.isTemplateExpression(node)) node.templateSpans.forEach((s) => visit(s.expression));
    else ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
};

/**
 * Messages that only Advanced settings shows: state passed to SettingsPanel
 * and to no other part of the page. Worked out from the sources, so a
 * message that starts showing elsewhere loses the exemption.
 */
const advancedSettingsSetters = () => {
  const settings = read("workshop/SettingsPanel.tsx");
  const props = settings.match(/export type SettingsPanelProps = \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const names = [...props.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]!);
  const others = readdirSync(join(DIR, "workshop"))
    .filter((f) => /\.tsx?$/.test(f) && f !== "SettingsPanel.tsx")
    .map((f) => read(`workshop/${f}`))
    .join("\n");
  // The page's own markup, less the SettingsPanel element.
  const page = read("ProjectDetails.tsx");
  const markup = page.slice(page.lastIndexOf("\n  return (")).replace(/<SettingsPanel[\s\S]*?\/>/, "");
  return new Set(
    names
      .filter((name) => !new RegExp(`\\b${name}\\b`).test(others) && !new RegExp(`\\b${name}\\b`).test(markup))
      .map((name) => `set${name[0]!.toUpperCase()}${name.slice(1)}`),
  );
};

const SCANNED = [
  "ProjectDetails.tsx",
  ...readdirSync(join(DIR, "workshop"))
    .filter((f) => /\.tsx?$/.test(f) && f !== "SettingsPanel.tsx")
    .map((f) => `workshop/${f}`),
];

describe("the jargon scan itself", () => {
  const sample = `
    const Demo = () => {
      notify("Unable to generate SOP.");
      setReportError("Report API unavailable.");
      window.forge.generateTrellisMesh({ label: "Trellis 2 mesh" });
      const items = [{ label: "CAD outputs", ready: true }];
      const quiet = config.llmProvider === "openai" ? 1 : 0;
      return (
        <div>
          <p>No CAD outputs yet</p>
          <p title="Trellis 2">AI 3D model from Trellis</p>
          <Details label="Parsed brief" hint="ok" />
          <img alt="Trellis mesh preview" />
          {ready ? "Mesh ready" : "Waiting"}
        </div>
      );
    };`;
  const hits = scanSource("sample.tsx", sample, new Set(["setConfigError"]));

  it("finds technical terms in toasts, messages, labels, text and attributes", () => {
    expect(hits.map((h) => `${h.where} ${h.text}`).sort()).toEqual(
      [
        "attr:alt Trellis mesh preview",
        "attr:label Parsed brief",
        "jsx-child Mesh ready",
        "jsx-text No CAD outputs yet",
        "prop:label CAD outputs",
        "set:setReportError Report API unavailable.",
        "toast Unable to generate SOP.",
      ].sort(),
    );
  });

  it("lets a title tooltip cover the text, and skips data sent to the backend", () => {
    expect(hits.map((h) => h.text)).not.toContain("AI 3D model from Trellis");
    expect(hits.map((h) => h.text)).not.toContain("Trellis 2 mesh");
  });

  it("works out which messages only Advanced settings shows", () => {
    const exempt = advancedSettingsSetters();
    expect(exempt.has("setConfigError")).toBe(true);
    expect(exempt.has("setReportError")).toBe(false);
    expect(exempt.has("setConceptError")).toBe(false);
  });
});

describe("no technical terms in what the workshop says", () => {
  it.each(SCANNED)("%s uses plain words, or a tooltip, for every user-facing string", (file) => {
    const hits = scanSource(file, read(file), advancedSettingsSetters());
    expect(hits.map((h) => `${h.file}:${h.line} [${h.where}] ${h.text}`)).toEqual([]);
  });
});

describe("the strings the review found", () => {
  const page = read("ProjectDetails.tsx");

  it("words the executive brief toasts plainly", () => {
    expect(page).toContain("notify(`Executive brief saved to: ${filePath}`)");
    expect(page).toContain('notify("Couldn\'t save the executive brief.")');
  });

  it("words the step-by-step guide toasts plainly", () => {
    expect(page).toContain('notify("The step-by-step guide isn\'t available.")');
    expect(page).toContain('notify("Couldn\'t write the step-by-step guide.")');
  });

  it("words the idea brief's empty state plainly", () => {
    expect(page).toContain("The idea brief hasn't been read yet. Start an analysis to read it.");
  });

  it("asks for an OpenAI key in plain words, with API key in a tooltip", () => {
    const wording = join(DIR, "workshop", "ConceptError.tsx");
    expect(existsSync(wording)).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ConceptError, CONCEPT_NEEDS_KEY } = require(wording) as {
      ConceptError: React.FC<{ message: string }>;
      CONCEPT_NEEDS_KEY: string;
    };
    expect(CONCEPT_NEEDS_KEY).toBe("Add an OpenAI key to make concept images.");
    const box = render(React.createElement(ConceptError, { message: CONCEPT_NEEDS_KEY }));
    expect(visibleText(box)).toBe("Add an OpenAI key to make concept images.");
    expect(findAll(box, (x) => /API key/.test(x.attrs.title ?? ""))).toHaveLength(1);
    expect(page.match(/CONCEPT_NEEDS_KEY/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
