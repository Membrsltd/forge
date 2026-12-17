import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

const RENDERER = resolve(__dirname, "../../../desktop-renderer/src/features/projects");

/** Transpile one renderer module, resolving its sibling imports the same way. */
const load = (name: string): Record<string, unknown> => {
  const cleanName = name.replace(/\.js$/, "");
  const file = existsSync(resolve(RENDERER, `${cleanName}.ts`))
    ? resolve(RENDERER, `${cleanName}.ts`)
    : resolve(RENDERER, `${cleanName}.tsx`);
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const module = { exports: {} as Record<string, unknown> };
  const req = (request: string): Record<string, unknown> => {
    if (request.startsWith("./")) return load(request.slice(2));
    if (request.endsWith(".css")) return {};
    if (request === "../../lib/toast") return { notify: () => {} };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(request) as Record<string, unknown>;
  };
  // eslint-disable-next-line no-new-func
  new Function("exports", "module", "require", js)(module.exports, module, req);
  return module.exports;
};

const loadBuildRouteFormatter = () => {
  const mod = load("buildRouteFormat");
  if (typeof mod.formatBuildRouteTextLines !== "function") {
    throw new Error("formatBuildRouteTextLines is not exported");
  }
  return mod as {
    formatBuildRouteTextLines: (route: unknown) => string[];
    formatCostUsd: (usd: number | null | undefined, note?: string) => string;
    formatTimeDays: (days: number | null | undefined, note?: string) => string;
  };
};

const sampleRouteWithChanges = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  prediction: false,
  designChanges: [
    {
      stage: "repair",
      subsystem: "unitEconomics",
      label: "20% lower acquisition cost",
      variable: "unitEconomics.cac",
      from: 450,
      to: 360,
      why: "Fixed payback period under acquisition cost +50%.",
    },
    {
      stage: "hardening",
      subsystem: "unitEconomics",
      label: "Raise clinic subscription price from £45/mo to £55/mo",
      variable: "unitEconomics.pricePerMonth",
      from: 45,
      to: 55,
      why: "Worst-case corner flipped from risky to healthy.",
    },
  ],
  designNote: "Build the repaired and hardened clinic pricing tier rather than the original £45/mo baseline.",
  knownBreaks: ["Clinic retention shifts under price increases were not modelled."],
  verdict: "walkable-with-gaps",
  constraintGaps: ["Equipment constraint unstated"],
  totalEstimatedCostUsd: 1250,
  totalEstimatedTimeDays: 21,
  measured: [
    { key: "ltvToCac", label: "lifetime value over customer acquisition cost", value: "4" },
    { key: "paybackMonths", label: "payback period", value: "12.5 months" },
  ],
  steps: [
    {
      order: 1,
      action: "Pilot onboarding workflow with 5 rural clinics at £55/mo and £360 target CAC.",
      successCriterion: "At least 4 of 5 clinics complete onboarding under £360 acquisition cost.",
      grounding: [
        { key: "ltvToCac", label: "lifetime value over customer acquisition cost", value: "4" },
      ],
      assumptions: ["Clinics accept £55/mo subscription without extra churn."],
      costEstimate: { usd: 800, note: "pilot hardware and travel" },
      timeEstimate: { days: 14 },
    },
    {
      order: 2,
      action: "Run 30-day retention check with clinic pharmacists.",
      successCriterion: "Monthly churn stays at or below 1.6%.",
      grounding: [],
      assumptions: ["Support tickets remain low without dedicated staff."],
      costEstimate: { usd: 450 },
      timeEstimate: { days: 7 },
    },
  ],
  unmeasured: ["Field battery life at 55 C ambient temperature"],
};

describe("buildRouteFormat", () => {
  it("returns no lines when route is missing", () => {
    const { formatBuildRouteTextLines } = loadBuildRouteFormatter();
    expect(formatBuildRouteTextLines(undefined)).toEqual([]);
  });

  it("formats design changes, designNote, known breaks, verdict, estimates, numbered steps, grounding, and unmeasured in order", () => {
    const { formatBuildRouteTextLines } = loadBuildRouteFormatter();
    const lines = formatBuildRouteTextLines(sampleRouteWithChanges);
    const joined = lines.join("\n");

    expect(joined).toContain("repair");
    expect(joined).toContain("hardening");
    expect(joined).toContain("20% lower acquisition cost");
    expect(joined).toContain("unitEconomics.cac");
    expect(joined).toContain("450 -> 360");
    expect(joined).toContain("Fixed payback period under acquisition cost +50%.");
    expect(joined).toContain("Raise clinic subscription price from £45/mo to £55/mo");
    expect(joined).toContain("unitEconomics.pricePerMonth");
    expect(joined).toContain("45 -> 55");
    expect(joined).toContain("Worst-case corner flipped from risky to healthy.");
    expect(joined).toContain("Build the repaired and hardened clinic pricing tier");
    expect(joined).toContain("Clinic retention shifts under price increases were not modelled.");
    expect(joined).toContain("walkable with gaps");
    expect(joined).toContain("$1,250");
    expect(joined).toContain("21 days");
    expect(joined).toContain("Equipment constraint unstated");
    expect(joined).toContain("1. Pilot onboarding workflow");
    expect(joined).toContain("2. Run 30-day retention check");
    expect(joined).toContain("nothing measured");
    expect(joined).toContain("Field battery life at 55 C ambient temperature");
    expect(joined).not.toContain("undefined");

    // Verify required section ordering
    const idxDesign = joined.indexOf("20% lower acquisition cost");
    const idxNote = joined.indexOf("Build the repaired and hardened clinic pricing tier");
    const idxBreaks = joined.indexOf("Clinic retention shifts under price increases");
    const idxVerdict = joined.indexOf("walkable with gaps");
    const idxStep1 = joined.indexOf("1. Pilot onboarding workflow");
    const idxUnmeasured = joined.indexOf("Field battery life at 55 C ambient temperature");
    expect(idxDesign).toBeGreaterThan(-1);
    expect(idxNote).toBeGreaterThan(idxDesign);
    expect(idxBreaks).toBeGreaterThan(idxNote);
    expect(idxVerdict).toBeGreaterThan(idxBreaks);
    expect(idxStep1).toBeGreaterThan(idxVerdict);
    expect(idxUnmeasured).toBeGreaterThan(idxStep1);
  });

  it("handles an explicit empty designChanges array (no changes applied)", () => {
    const { formatBuildRouteTextLines } = loadBuildRouteFormatter();
    const joined = formatBuildRouteTextLines({
      candidateId: "c-unchanged",
      candidateTitle: "Baseline aluminium bracket",
      prediction: false,
      designChanges: [],
      verdict: "walkable",
      totalEstimatedCostUsd: 200,
      totalEstimatedTimeDays: 3,
      measured: [],
      steps: [
        {
          order: 1,
          action: "Machine bracket from 6061-T6 bar stock.",
          successCriterion: "Dimensions within +/- 0.1 mm.",
          grounding: [{ key: "safetyFactor", label: "safety factor", value: "2.4" }],
          assumptions: [],
          costEstimate: { usd: 200 },
          timeEstimate: { days: 3 },
        },
      ],
      unmeasured: [],
    }).join("\n");

    expect(joined).toMatch(/no (?:repair or hardening )?design changes|original winning candidate/i);
    expect(joined).toContain("walkable");
    expect(joined).not.toContain("undefined");
  });

  it("still shows design changes and known breaks on an error route", () => {
    const { formatBuildRouteTextLines } = loadBuildRouteFormatter();
    const joined = formatBuildRouteTextLines({
      candidateId: "c-err",
      candidateTitle: "2.4 m aluminium sensor mast",
      prediction: true,
      designChanges: [
        {
          stage: "repair",
          subsystem: "beam",
          label: "15% deeper beam section",
          variable: "beam.height_m",
          from: 0.06,
          to: 0.069,
          why: "Fixed safety factor under 25% overload.",
        },
      ],
      designNote: "Use the deeper 0.069 m section.",
      knownBreaks: ["Circuit subsystem remains untested."],
      steps: [],
      measured: [],
      unmeasured: [],
      error: "The build route could not be produced: model timed out.",
    }).join("\n");

    expect(joined).toContain("15% deeper beam section");
    expect(joined).toContain("beam.height_m");
    expect(joined).toContain("0.06 -> 0.069");
    expect(joined).toContain("Use the deeper 0.069 m section.");
    expect(joined).toContain("Circuit subsystem remains untested.");
    expect(joined).toContain("model timed out");
    expect(joined).not.toContain("undefined");
  });

  it("renders older routes without new fields cleanly without 'undefined' and without claiming no changes were needed", () => {
    const { formatBuildRouteTextLines } = loadBuildRouteFormatter();
    const oldRoute = {
      candidateId: "c-legacy",
      candidateTitle: "Legacy saved candidate",
      prediction: false,
      measured: [{ key: "vout", label: "output voltage", value: "4.9 V" }],
      steps: [
        {
          order: 1,
          action: "Assemble divider on breadboard.",
          successCriterion: "Vout reads 4.5-5.5 V.",
          grounding: [{ key: "vout", label: "output voltage", value: "4.9 V" }],
          assumptions: ["Breadboard contact resistance is negligible."],
        },
      ],
      unmeasured: ["Thermal drift"],
    };

    const joined = formatBuildRouteTextLines(oldRoute).join("\n");
    expect(joined).toContain("Legacy saved candidate");
    expect(joined).toContain("1. Assemble divider on breadboard.");
    expect(joined).toContain("not estimated");
    expect(joined).not.toContain("undefined");
    expect(joined).not.toMatch(/no (?:repair or hardening )?design changes|no changes were needed|original winning candidate/i);
  });

  it("renders null and missing estimates as 'not estimated', never as 0", () => {
    const { formatBuildRouteTextLines, formatCostUsd, formatTimeDays } = loadBuildRouteFormatter();
    expect(formatCostUsd(null)).toBe("not estimated");
    expect(formatCostUsd(undefined)).toBe("not estimated");
    expect(formatTimeDays(null)).toBe("not estimated");
    expect(formatTimeDays(undefined)).toBe("not estimated");

    const joined = formatBuildRouteTextLines({
      candidateId: "c-null-est",
      candidateTitle: "Unestimated candidate",
      prediction: false,
      verdict: "walkable-with-gaps",
      totalEstimatedCostUsd: null,
      totalEstimatedTimeDays: null,
      measured: [],
      steps: [
        {
          order: 1,
          action: "Request vendor quote for custom enclosure.",
          successCriterion: "Receive two written quotes.",
          grounding: [],
          assumptions: [],
          costEstimate: { usd: null },
          timeEstimate: { days: null },
        },
      ],
      unmeasured: [],
    }).join("\n");

    expect(joined).toContain("not estimated");
    expect(joined).not.toMatch(/\$0\b/);
    expect(joined).not.toMatch(/\b0 days?\b/);
    expect(joined).toContain("nothing measured");
  });

  it("includes the build route in JobExport Markdown and JobExportPdf output", () => {
    const { formatJobMarkdown } = load("JobExport") as {
      formatJobMarkdown: (
        job: unknown,
        variation?: unknown,
        redesign?: unknown,
        redesignPath?: unknown,
        explorer?: unknown
      ) => string;
    };
    const { formatBuildRoutePdfSection, buildJobPdfBytes } = load("JobExportPdf") as {
      formatBuildRoutePdfSection: (route?: unknown) => string | null;
      buildJobPdfBytes: (args: unknown) => Uint8Array;
    };

    const explorer = {
      rounds: 1,
      attempted: 1,
      message: "ok",
      candidates: [],
      buildRoute: sampleRouteWithChanges,
    };

    const job = {
      id: "job-br-1",
      projectId: "p1",
      status: "done",
      startedAt: "2026-12-17T00:00:00.000Z",
      endedAt: "2026-12-17T00:01:00.000Z",
      stages: { explore: "done" },
      logs: [],
    };

    const md = formatJobMarkdown(job, undefined, undefined, undefined, explorer);
    expect(md).toContain("## Build route");
    expect(md).toContain("20% lower acquisition cost");
    expect(md).toContain("450 -> 360");
    expect(md).toContain("Raise clinic subscription price from £45/mo to £55/mo");
    expect(md).toContain("Clinic retention shifts under price increases were not modelled.");
    expect(md).toContain("walkable with gaps");
    expect(md).toContain("1. Pilot onboarding workflow");
    expect(md).toContain("nothing measured");

    const pdfSection = formatBuildRoutePdfSection(sampleRouteWithChanges);
    expect(pdfSection).not.toBeNull();
    expect(pdfSection).toContain("Build route");
    expect(pdfSection).toContain("20% lower acquisition cost");
    expect(pdfSection).toContain("450 -> 360");
    expect(pdfSection).toContain("walkable with gaps");
    expect(pdfSection).toContain("nothing measured");

    const pdfBytes = buildJobPdfBytes({ jobId: job.id, job, explorer });
    const pdfText = Buffer.from(pdfBytes).toString("latin1");
    expect(pdfText).toContain("Build route");
    expect(pdfText).toContain("20% lower acquisition cost");
  });

  it("renders design changes, known breaks, verdict, and estimates in BuildRouteView including error branch", () => {
    const { BuildRouteView } = load("CandidateTree") as {
      BuildRouteView: (props: unknown) => unknown;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { renderToStaticMarkup } = require("react-dom/server") as {
      renderToStaticMarkup: (node: unknown) => string;
    };

    const html = renderToStaticMarkup(BuildRouteView({ route: sampleRouteWithChanges }));
    expect(html).toContain("20% lower acquisition cost");
    expect(html).toContain("unitEconomics.cac");
    expect(html).toContain("450");
    expect(html).toContain("360");
    expect(html).toContain("repair");
    expect(html).toContain("hardening");
    expect(html).toContain("Clinic retention shifts under price increases were not modelled.");
    expect(html).toContain("walkable with gaps");
    expect(html).toContain("$1,250");
    expect(html).toContain("21 days");

    const errHtml = renderToStaticMarkup(
      BuildRouteView({
        route: {
          ...sampleRouteWithChanges,
          steps: [],
          error: "Route generation failed.",
        },
      })
    );
    expect(errHtml).toContain("Route generation failed.");
    expect(errHtml).toContain("20% lower acquisition cost");
    expect(errHtml).toContain("Clinic retention shifts under price increases were not modelled.");
  });
});
