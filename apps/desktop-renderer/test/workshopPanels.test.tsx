// Item 6, second round: the workshop groups Redesign, Survival and the
// exports behind labelled folds, is split into readable pieces, and says
// things plainly with the technical names kept in tooltips.
import { describe, expect, it } from "@jest/globals";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import {
  ProjectDetails,
  type WorkshopJob,
  type WorkshopParsedIdea,
  type WorkshopProject,
  type WorkshopReport,
} from "../src/features/projects/ProjectDetails";
import { findAll, hasClass, render, text, visibleText, type El } from "./html";
import { report as fixtureReport } from "./fixtures/report";
import { explorer } from "./fixtures/result";

const noop = () => undefined;
const project: WorkshopProject = {
  id: fixtureReport.projectId,
  name: "Solar vaccine cooler",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: "2026-12-10T14:00:00.000Z",
  lastRunAt: "2026-12-10T14:30:00.000Z",
};
const parsedIdea: WorkshopParsedIdea = {
  title: "Solar vaccine cooler",
  summary: "A solar-assisted vaccine cooler that holds 2–8 °C for clinics without reliable power.",
  constraints: ["Hold 2–8 °C for 72 hours at 43 °C ambient"],
  assumptions: ["Clinics open the box at most six times a day"],
  targetUsers: ["Rural clinic nurses"],
  environment: ["43 °C ambient"],
  risks: ["Vacuum panels can be punctured"],
  updatedAt: "2026-12-10T14:20:00.000Z",
};
const jobs: WorkshopJob[] = [
  { id: "job-1", projectId: project.id, status: "completed", startedAt: "2026-12-10T14:25:00.000Z", endedAt: "2026-12-10T14:30:00.000Z" },
];
// The latest run carries the explorer's stress test and repairs, as a full
// analysis with the lab tools on does.
const withTools = {
  ...fixtureReport,
  payload: { ...fixtureReport.payload, labResults: { explorer } },
} as unknown as WorkshopReport;

const workshop = (r: WorkshopReport | null) =>
  render(
    <ProjectDetails
      project={project}
      onBack={noop}
      onOpenWizard={noop}
      onRunAnalysis={noop}
      onRunSimulation={noop}
      onViewReport={noop}
      onProjectUpdated={noop}
      initialData={{ report: r, parsedIdea, jobs, evidence: [] }}
    />,
  );

const folds = (root: El) => findAll(root, (x) => x.tag === "details" && hasClass(x, "fold"));
const label = (fold: El) => text(findAll(fold, (x) => hasClass(x, "fold__label"))[0]!);
const foldNamed = (root: El, name: RegExp) => folds(root).filter((f) => name.test(label(f)));
const closed = (fold: El) => !("open" in fold.attrs);
const byId = (root: El, id: string) => findAll(root, (x) => x.attrs.id === id)[0];

describe("Redesign and Survival sit on this page, each behind a labelled closed fold", () => {
  const page = workshop(withTools);

  it("puts the stress test in a closed fold that names Survival", () => {
    const [fold, ...rest] = foldNamed(page, /Survival/);
    expect(rest).toHaveLength(0);
    expect(fold).toBeDefined();
    expect(closed(fold!)).toBe(true);
    expect(text(fold!)).toContain("What survives real-world conditions");
    expect(visibleText(page)).not.toContain("What survives real-world conditions");
  });

  it("puts the repairs in a closed fold that names Redesign", () => {
    const [fold, ...rest] = foldNamed(page, /Redesign/);
    expect(rest).toHaveLength(0);
    expect(fold).toBeDefined();
    expect(closed(fold!)).toBe(true);
    expect(findAll(fold!, (x) => hasClass(x, "redesign"))).toHaveLength(1);
    expect(text(fold!)).toContain("Design repairs");
  });

  it("groups both under one section with an h2, that the nav points to", () => {
    const section = byId(page, "section-stress");
    expect(section).toBeDefined();
    expect(findAll(section!, (x) => /^h[1-6]$/.test(x.tag))[0]?.tag).toBe("h2");
    expect(foldNamed(section!, /Survival/)).toHaveLength(1);
    expect(foldNamed(section!, /Redesign/)).toHaveLength(1);
    const nav = findAll(page, (x) => x.tag === "nav" && hasClass(x, "details__sections"))[0]!;
    for (const name of ["Redesign", "Survival"]) {
      const row = findAll(nav, (x) => x.tag === "li").find((li) => text(li).startsWith(name))!;
      expect(text(row)).toMatch(/on this page/);
    }
  });

  it("says so plainly when the latest run has no stress test or repairs", () => {
    const section = byId(workshop(fixtureReport as unknown as WorkshopReport), "section-stress");
    expect(section).toBeDefined();
    expect(visibleText(section!)).toMatch(/No stress test or repairs/);
  });

  it("keeps the heading order with the panels inside", () => {
    const levels = findAll(page, (x) => /^h[1-6]$/.test(x.tag)).map((h) => Number(h.tag[1]));
    expect(levels[0]).toBe(1);
    levels.forEach((level, i) => {
      if (i > 0) expect(level).toBeLessThanOrEqual(levels[i - 1]! + 1);
    });
  });
});

describe("the exports sit behind one labelled closed fold", () => {
  const page = workshop(withTools);
  const EXPORTS = [
    /^Export PDF$/,
    /^Executive PDF$/,
    /^Executive brief with images/,
    /^Prototype pack$/,
    /^Business pack$/,
    /^Export pitch pack$/,
    /^Export compliance pack$/,
    /^Supplier quote pack$/,
    /^Parts list \(CSV\)$/,
    /^Parts list \(JSON\)$/,
  ];

  it("has one closed fold named for exports, holding every export button", () => {
    const [fold, ...rest] = foldNamed(page, /Export/);
    expect(rest).toHaveLength(0);
    expect(fold).toBeDefined();
    expect(closed(fold!)).toBe(true);
    const inside = findAll(fold!, (x) => x.tag === "button").map(text);
    for (const name of EXPORTS) expect({ name: String(name), found: inside.some((t) => name.test(t)) }).toEqual({ name: String(name), found: true });
  });

  it("shows no export button until the fold is opened", () => {
    const shown = visibleText(byId(page, "section-workspace")!);
    for (const name of ["Export PDF", "Executive PDF", "Prototype pack", "Business pack", "Export pitch pack", "Parts list"]) {
      expect(shown).not.toContain(name);
    }
  });
});

describe("the workshop is split into readable pieces", () => {
  const DIR = join(__dirname, "..", "src", "features", "projects");
  const source = readFileSync(join(DIR, "ProjectDetails.tsx"), "utf8");
  const PIECES = ["WorkshopSummary", "WorkshopSectionNav", "WorkshopPanel", "BuildPlanPanel", "SettingsPanel", "StressAndRepairs"];

  it.each(PIECES)("has %s in its own file, exported and rendered by the page", (name) => {
    const file = join(DIR, "workshop", `${name}.tsx`);
    expect(existsSync(file)).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = existsSync(file) ? (require(file) as Record<string, unknown>) : {};
    expect(typeof mod[name]).toBe("function");
    expect(source).toMatch(new RegExp(`from "\\./workshop/${name}"`));
    expect(source).toMatch(new RegExp(`<${name}\\b`));
  });

  it("leaves the page component far shorter", () => {
    expect(source.split("\n").length).toBeLessThan(4000);
  });
});

describe("plain labels, with the technical names in tooltips", () => {
  const page = workshop(withTools);
  const TERMS = ["BOM", "RFQ", "STL", "OpenSCAD", "Trellis"];
  const settings = byId(page, "section-config")!;
  // The provider settings are technical by nature and stay in their fold.
  const outsideSettings = findAll(page, (x) => !findAll(settings, (y) => y === x).length);
  const titles = findAll(page, (x) => typeof x.attrs.title === "string").map((x) => x.attrs.title!);

  it.each(TERMS)("shows %s nowhere on screen", (term) => {
    expect(visibleText(page)).not.toMatch(new RegExp(`\\b${term}\\b`));
  });

  it.each(TERMS)("labels no button or status row with %s, even inside a fold", (term) => {
    const labelled = outsideSettings
      .filter((x) => x.tag === "button" || (x.tag === "span" && x.children.every((c) => typeof c === "string")))
      .map(text)
      .filter((t) => new RegExp(`\\b${term}\\b`).test(t));
    expect(labelled).toEqual([]);
  });

  it.each(TERMS)("keeps %s in a tooltip", (term) => {
    expect(titles.some((t) => new RegExp(`\\b${term}\\b`).test(t))).toBe(true);
  });

  it("drops the other jargon from what is on screen", () => {
    const shown = visibleText(page);
    for (const word of [/\bParsed\b/, /\bparsed\b/, /infographic/i, /\breel\b/i, /\bprovider\b/i, /API settings/]) {
      expect({ word: String(word), shown: word.test(shown) }).toEqual({ word: String(word), shown: false });
    }
  });
});

// ------------------------------------------------ dialogs and later states

/** Loaded at run time so a missing module fails its own test, not the file. */
const load = <T,>(name: string, exported: string): T | undefined => {
  const base = join(__dirname, "..", "src", "features", "projects", "workshop", name);
  const file = [`${base}.tsx`, `${base}.ts`].find((f) => existsSync(f)) ?? `${base}.tsx`;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return existsSync(file) ? ((require(file) as Record<string, unknown>)[exported] as T) : undefined;
};
const titled = (root: El, term: RegExp) => findAll(root, (x) => term.test(x.attrs.title ?? ""));

describe("plain labels in the dialogs and later states", () => {
  it("calls the roadmap step's SOP a step-by-step guide, with SOP in a tooltip", () => {
    const { RoadmapStepDialog } = require("../src/features/projects/workshop/RoadmapStepDialog") as typeof import("../src/features/projects/workshop/RoadmapStepDialog");
    const dialog = render(
      <RoadmapStepDialog
        roadmapDetail={{ title: "Thermal mock-up", summary: "Build and test it.", checklist: [], inputs: [], risks: [], outputs: [] } as never}
        roadmapMeta={{}}
        sopGenerating={false}
        handleGenerateSop={async () => undefined}
        setRoadmapDetail={() => undefined}
        updateRoadmapMeta={() => undefined}
      />,
    );
    const shown = visibleText(dialog);
    expect(shown).toContain("Step-by-step guide");
    expect(findAll(dialog, (x) => x.tag === "button").map(text)).toContain("Write the step-by-step guide");
    expect(shown).not.toMatch(/\bSOPs?\b/);
    expect(titled(dialog, /\bSOP\b/).length).toBeGreaterThan(0);
  });

  it("says 3D model ready, with mesh in a tooltip", () => {
    const ModelReadyNote = load<React.FC<{ label: string; onOpen: () => void }>>("ModelReadyNote", "ModelReadyNote");
    expect(ModelReadyNote).toBeDefined();
    const note = render(React.createElement(ModelReadyNote!, { label: "Concept 1", onOpen: () => undefined }));
    expect(visibleText(note)).toContain("3D model ready");
    expect(visibleText(note)).not.toMatch(/\bmesh\b/i);
    expect(titled(note, /\bmesh\b/i).length).toBeGreaterThan(0);
  });

  it("titles the conversion dialog Making the 3D model, with Trellis 2 in a tooltip", () => {
    const ModelConversionDialog = load<React.FC<Record<string, unknown>>>("ModelConversionDialog", "ModelConversionDialog");
    expect(ModelConversionDialog).toBeDefined();
    // Its animated overlay keeps a seed in localStorage; Node has no window.
    const g = globalThis as { window?: unknown };
    const hadWindow = "window" in g;
    const previous = g.window;
    g.window = { localStorage: { getItem: () => "seed", setItem: () => undefined } };
    let dialog: El;
    try {
      dialog = render(
      React.createElement(ModelConversionDialog!, {
        trellisProgress: { status: "running", percent: 40, phase: "Working", etaMs: 30000 },
        setTrellisProgress: () => undefined,
        trellisMessage: null,
        trellisSteps: [{ label: "Prep concept input", until: 12 }],
        formatEta: () => "30 s",
      }),
    );
    } finally {
      if (hadWindow) g.window = previous;
      else delete g.window;
    }
    expect(visibleText(dialog)).toContain("Making the 3D model");
    expect(visibleText(dialog)).not.toMatch(/Trellis/);
    expect(titled(dialog, /Trellis 2/).length).toBeGreaterThan(0);
  });

  it("leaves none of the old labels in the page's sources", () => {
    const DIR = join(__dirname, "..", "src", "features", "projects");
    const files = ["ProjectDetails.tsx", ...["WorkshopPanel", "BuildPlanPanel", "RoadmapStepDialog"].map((n) => `workshop/${n}.tsx`)];
    const all = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
    for (const old of [">3D mesh ready<", '"Generate SOP"', ">SOP (execution guide)<", ">Trellis 2 Conversion<", "Generate an SOP"]) {
      expect({ old, found: all.includes(old) }).toEqual({ old, found: false });
    }
  });
});

// ------------------------------------------------ the build pack link

/** A minimal DOM over the rendered markup: enough for closest() and open. */
type Node = { el: El; parent: Node | null; open: boolean; scrolled: boolean; children: Node[] };
const dom = (root: El) => {
  const build = (el: El, parent: Node | null): Node => {
    const node: Node = { el, parent, open: "open" in el.attrs, scrolled: false, children: [] };
    node.children = el.children.filter((c): c is El => typeof c !== "string").map((c) => build(c, node));
    return node;
  };
  const top = build(root, null);
  const all: Node[] = [];
  const walk = (n: Node) => { all.push(n); n.children.forEach(walk); };
  walk(top);
  const wrap = (n: Node | null): unknown =>
    n && {
      get open() { return n.open; },
      set open(v: boolean) { n.open = v; },
      tagName: n.el.tag.toUpperCase(),
      closest: (sel: string) => { for (let p: Node | null = n; p; p = p.parent) if (p.el.tag === sel) return wrap(p); return null; },
      get parentElement() { return wrap(n.parent); },
      scrollIntoView: () => { n.scrolled = true; },
      querySelector: () => null,
    };
  return { all, doc: { getElementById: (id: string) => wrap(all.find((n) => n.el.attrs.id === id) ?? null) } };
};

describe("the build plan's link to the exports opens them", () => {
  const page = workshop(withTools);

  it("puts the build pack's id inside the Exports fold", () => {
    const [fold] = foldNamed(page, /Exports and packs/);
    expect(fold).toBeDefined();
    expect(findAll(fold!, (x) => x.attrs.id === "section-build-pack")).toHaveLength(1);
  });

  it("opens the Exports fold and scrolls to the pack when the link is followed", () => {
    const revealSection = load<(id: string, doc: unknown) => boolean>("revealSection", "revealSection");
    expect(revealSection).toBeDefined();
    const { all, doc } = dom(page);
    expect(revealSection!("section-build-pack", doc)).toBe(true);
    const fold = all.find((n) => n.el.tag === "details" && /Exports and packs/.test(label(n.el)))!;
    expect(fold.open).toBe(true);
    expect(all.find((n) => n.el.attrs.id === "section-build-pack")!.scrolled).toBe(true);
  });

  it("names the link for what it opens, and the page uses the shared reveal", () => {
    const plan = byId(page, "section-build-mode")!;
    expect(findAll(plan, (x) => x.tag === "button").map(text)).toContain("Open exports and packs");
    const source = readFileSync(join(__dirname, "..", "src", "features", "projects", "ProjectDetails.tsx"), "utf8");
    expect(source).toMatch(/revealSection\(id\)/);
  });
});

// ------------------------------------------------ making the 3D model

type Step = { label: string; term?: string; until: number };
type Conversion = {
  MODEL_STEPS: Step[];
  modelPhase: (percent: number) => string;
  MODEL_MESSAGES: { unavailable: string; saved: (path: string) => string; made: string; failed: string };
  ModelMessage: React.FC<{ message: string }>;
};
const conversion = () => load<Conversion>("modelConversion", "MODEL_STEPS")
  ? (require(join(__dirname, "..", "src", "features", "projects", "workshop", "modelConversion")) as Conversion)
  : undefined;
const PLAIN_STEPS = [
  "Preparing the image",
  "Reading its shape",
  "Sketching the rough form",
  "Refining the shape",
  "Adding surface and colour",
  "Saving the files",
];
const MODEL_JARGON = /Trellis|\bmesh|latent|conditioning|sparse|adapter|\bAPI\b/i;

/** Renders the conversion dialog; its animated overlay reads localStorage. */
const conversionDialog = (props: Record<string, unknown>) => {
  const Dialog = load<React.FC<Record<string, unknown>>>("ModelConversionDialog", "ModelConversionDialog")!;
  const g = globalThis as { window?: unknown };
  const hadWindow = "window" in g;
  const previous = g.window;
  g.window = { localStorage: { getItem: () => "seed", setItem: () => undefined } };
  try {
    return render(React.createElement(Dialog, { setTrellisProgress: () => undefined, formatEta: () => "2:00", trellisMessage: null, ...props }));
  } finally {
    if (hadWindow) g.window = previous;
    else delete g.window;
  }
};

describe("making the 3D model, in plain words", () => {
  it("names the six steps plainly, in order", () => {
    const mod = conversion();
    expect(mod).toBeDefined();
    expect(mod!.MODEL_STEPS.map((s) => s.label)).toEqual(PLAIN_STEPS);
    expect(mod!.MODEL_STEPS.map((s) => s.until)).toEqual([12, 28, 55, 78, 92, 100]);
  });

  it("keeps each step's technical name in a tooltip, and shows none on screen", () => {
    const mod = conversion();
    expect(mod).toBeDefined();
    const dialog = conversionDialog({
      trellisProgress: { status: "running", percent: 60, phase: mod!.modelPhase(60), etaMs: 120000 },
      trellisSteps: mod!.MODEL_STEPS,
    });
    const shown = visibleText(dialog);
    for (const label of PLAIN_STEPS) expect(shown).toContain(label);
    expect(shown).not.toMatch(MODEL_JARGON);
    for (const label of PLAIN_STEPS) {
      const [span] = findAll(dialog, (x) => x.tag === "span" && text(x) === label);
      expect({ label, title: span?.attrs.title ?? "" }).toEqual({ label, title: expect.stringMatching(/\w/) });
    }
    expect(titled(dialog, /Trellis 2/).length).toBeGreaterThan(0);
    expect(titled(dialog, /mesh/i).length).toBeGreaterThan(0);
  });

  it("reports the phase in the same plain words, at the same points", () => {
    const mod = conversion();
    expect(mod).toBeDefined();
    expect([0, 11, 12, 40, 60, 80, 92, 100].map(mod!.modelPhase)).toEqual([
      "Preparing the image",
      "Preparing the image",
      "Reading its shape",
      "Sketching the rough form",
      "Refining the shape",
      "Adding surface and colour",
      "Saving the files",
      "Saving the files",
    ]);
  });

  it("says plainly when making the model failed, with the adapter in a tooltip", () => {
    const dialog = conversionDialog({
      trellisProgress: { status: "error", percent: 40, phase: "Failed", etaMs: 0 },
      trellisSteps: [{ label: "Preparing the image", term: "Prep concept input", until: 12 }],
    });
    expect(visibleText(dialog)).toContain("Making the 3D model failed");
    expect(visibleText(dialog)).not.toMatch(MODEL_JARGON);
    expect(titled(dialog, /adapter/).length).toBeGreaterThan(0);
  });

  it("words the messages plainly", () => {
    const mod = conversion();
    expect(mod).toBeDefined();
    expect(mod!.MODEL_MESSAGES.unavailable).toBe("The AI 3D model service isn't available.");
    expect(mod!.MODEL_MESSAGES.saved("/home/u/forge/p1/model.glb")).toBe("3D model saved: /home/u/forge/p1/model.glb");
    expect(mod!.MODEL_MESSAGES.failed).toMatch(/^Making the 3D model failed/);
    for (const message of [mod!.MODEL_MESSAGES.unavailable, mod!.MODEL_MESSAGES.made, mod!.MODEL_MESSAGES.failed]) {
      expect(message).not.toMatch(MODEL_JARGON);
    }
  });

  it("shows a message with Trellis 2 and the mesh in its tooltip", () => {
    const mod = conversion();
    expect(mod).toBeDefined();
    const note = render(React.createElement(mod!.ModelMessage, { message: mod!.MODEL_MESSAGES.saved("/p/model.glb") }));
    expect(visibleText(note)).toContain("3D model saved");
    expect(titled(note, /Trellis 2/).length).toBeGreaterThan(0);
    expect(titled(note, /mesh/i).length).toBeGreaterThan(0);
  });

  it("calls a stored model the AI 3D model, keeping its stored name in a tooltip", () => {
    const ModelReadyNote = load<React.FC<{ label: string; onOpen: () => void }>>("ModelReadyNote", "ModelReadyNote")!;
    const note = render(React.createElement(ModelReadyNote, { label: "Prototype pack Trellis mesh", onOpen: () => undefined }));
    expect(visibleText(note)).toContain("AI 3D model");
    expect(visibleText(note)).not.toMatch(MODEL_JARGON);
    expect(titled(note, /Prototype pack Trellis mesh/).length).toBe(1);
  });

  it("leaves none of the old wording in the page's sources", () => {
    const DIR = join(__dirname, "..", "src", "features", "projects");
    const files = ["ProjectDetails.tsx", "workshop/WorkshopPanel.tsx", "workshop/ModelConversionDialog.tsx"];
    const all = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
    for (const old of [
      "Encode image conditioning", "Encoding image conditioning", "Refine shape latents", "Refining shape latents",
      "Extract mesh + textures", "Extracting mesh + textures", "Sample sparse structure", "Sampling sparse structure",
      "Trellis converter API unavailable", "Saved mesh:", "Mesh generated.", "Review the adapter logs", "Trellis conversion failed.",
    ]) {
      expect({ old, found: all.includes(old) }).toEqual({ old, found: false });
    }
  });

  it("still sends the backend the stored label it reads", () => {
    const source = readFileSync(join(__dirname, "..", "src", "features", "projects", "ProjectDetails.tsx"), "utf8");
    expect(source).toContain('label: "Trellis 2 mesh"');
  });
});

describe("the page's smaller cleanups", () => {
  const page = workshop(withTools);

  it("heads the dates panel Dates, so it is not taken for the overview", () => {
    const panel = byId(page, "section-overview")!;
    expect(text(findAll(panel, (x) => x.tag === "h2")[0]!)).toBe("Dates");
    expect(findAll(page, (x) => x.tag === "h2" && text(x) === "Project overview")).toHaveLength(0);
  });

  it("imports no export component it no longer renders", () => {
    const source = readFileSync(join(__dirname, "..", "src", "features", "projects", "ProjectDetails.tsx"), "utf8");
    expect(source).not.toMatch(/import \{ JobExport(Pdf)? \}/);
  });
});

// ------------------------------------------------ export messages, readiness, AI tile

type Wording = {
  EXPORT_MESSAGES: {
    partsListSaved: (path: string) => string;
    partsListUnavailable: string;
    quotePackSaved: (path: string) => string;
    quotePackUnavailable: string;
    businessPackSaved: string;
  };
};
const wording = () =>
  existsSync(join(__dirname, "..", "src", "features", "projects", "workshop", "workshopWording.ts"))
    ? (require("../src/features/projects/workshop/workshopWording") as Wording)
    : undefined;
const EXPORT_JARGON = /\bBOM\b|\bRFQ\b/;

describe("the export messages, in plain words", () => {
  it("words each message plainly", () => {
    const mod = wording();
    expect(mod).toBeDefined();
    const m = mod!.EXPORT_MESSAGES;
    expect(m.partsListSaved("/p/bom.csv")).toBe("Parts list saved: /p/bom.csv");
    expect(m.partsListUnavailable).toBe("Parts list export isn't available.");
    expect(m.quotePackSaved("/p/rfq.zip")).toBe("Supplier quote pack saved: /p/rfq.zip");
    expect(m.quotePackUnavailable).toBe("Supplier quote pack export isn't available.");
    expect(m.businessPackSaved).toBe("Business pack saved (build roadmap, supplier quote pack, compliance).");
  });

  it.each([
    ["Parts list saved: /p/parts.csv", /\bBOM\b/],
    ["Parts list export isn't available.", /\bBOM\b/],
    ["Supplier quote pack saved: /p/quotes.zip", /\bRFQ\b/],
    ["Supplier quote pack export isn't available.", /\bRFQ\b/],
    ["Business pack saved (build roadmap, supplier quote pack, compliance).", /\bRFQ\b/],
  ])("shows %s with the technical name in a tooltip", (message, term) => {
    const BuildPackMessage = load<React.FC<{ message: string }>>("BuildPackMessage", "BuildPackMessage");
    expect(BuildPackMessage).toBeDefined();
    const box = render(React.createElement(BuildPackMessage!, { message }));
    expect(visibleText(box)).toContain(message);
    expect(visibleText(box)).not.toMatch(EXPORT_JARGON);
    expect(titled(box, term).length).toBe(1);
  });

  it("leaves no old export wording in the page's sources", () => {
    const source = readFileSync(join(__dirname, "..", "src", "features", "projects", "ProjectDetails.tsx"), "utf8");
    for (const old of ["BOM export unavailable", "BOM exported:", "RFQ pack export unavailable", "RFQ pack exported:", "Business pack exported (build roadmap, RFQ, compliance)"]) {
      expect({ old, found: source.includes(old) }).toEqual({ old, found: false });
    }
  });
});

describe("the build plan's readiness list, in plain words", () => {
  const page = workshop(withTools);
  const checklist = () => findAll(byId(page, "section-build-mode")!, (x) => hasClass(x, "details__check-item"));
  const labelled = (label: string) =>
    checklist().flatMap((item) => findAll(item, (x) => x.tag === "span" && text(x) === label))[0];

  it.each([
    ["Idea brief read", /parsed/i],
    ["3D model files", /\bCAD\b/],
  ])("says %s, with the technical name in a tooltip", (label, term) => {
    const span = labelled(label);
    expect(span).toBeDefined();
    expect(span!.attrs.title ?? "").toMatch(term);
  });

  it("drops Idea parsed and CAD outputs from the labels", () => {
    const labels = checklist().map(text);
    expect(labels).not.toContain("Idea parsed");
    expect(labels).not.toContain("CAD outputs");
    expect(labels).toHaveLength(10);
  });
});

describe("the AI status tile, in plain words", () => {
  type TileProps = {
    config: { useMockAgents?: boolean };
    configLoading: boolean;
    aiReady: boolean;
    aiProviderLabel: string;
    onView: () => void;
  };
  const tile = (props: Partial<TileProps>) => {
    const AiStatusTile = load<React.FC<TileProps>>("AiStatusTile", "AiStatusTile");
    expect(AiStatusTile).toBeDefined();
    return render(
      React.createElement(AiStatusTile!, {
        config: {},
        configLoading: false,
        aiReady: true,
        aiProviderLabel: "Anthropic API",
        onView: noop,
        ...props,
      }),
    );
  };

  it("says Anthropic connected, with the old wording in a tooltip", () => {
    const box = tile({});
    expect(visibleText(box)).toContain("Anthropic connected");
    expect(visibleText(box)).not.toMatch(/\bAPI\b/);
    expect(titled(box, /Anthropic API ready/).length).toBe(1);
  });

  it.each([
    ["OpenAI API", "OpenAI connected"],
    ["Codex", "ChatGPT connected"],
    ["Meridian", "Meridian connected"],
  ])("says %s plainly", (provider, expected) => {
    const box = tile({ aiProviderLabel: provider });
    expect(visibleText(box)).toContain(expected);
    expect(visibleText(box)).not.toMatch(/\bAPI\b/);
  });

  it("says Demo mode (sample results) in demo mode, with the old wording in a tooltip", () => {
    const box = tile({ config: { useMockAgents: true }, aiProviderLabel: "Offline demo" });
    expect(visibleText(box)).toContain("Demo mode (sample results)");
    expect(visibleText(box)).not.toMatch(/\bmock\b/i);
    expect(titled(box, /Offline mock agents enabled/).length).toBe(1);
  });

  it("still says what to do when no AI is connected, and still offers View", () => {
    const box = tile({ aiReady: false, aiProviderLabel: "OpenAI API" });
    expect(visibleText(box)).toContain("Open Settings to connect an AI");
    expect(findAll(box, (x) => x.tag === "button").map(text)).toEqual(["View"]);
  });

  it("is what the workshop shows", () => {
    const source = readFileSync(join(__dirname, "..", "src", "features", "projects", "workshop", "WorkshopPanel.tsx"), "utf8");
    expect(source).toMatch(/<AiStatusTile\b/);
    expect(source).toMatch(/<BuildPackMessage\b/);
    expect(source).not.toMatch(/Offline mock agents enabled/);
  });
});
