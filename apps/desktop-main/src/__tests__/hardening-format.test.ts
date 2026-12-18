import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

const RENDERER = resolve(__dirname, "../../../desktop-renderer/src/features/projects");

/** Transpile one renderer module, resolving its sibling imports the same way. */
const loadFile = (filePath: string): Record<string, unknown> => {
  const cleanPath = filePath.replace(/\.js$/, "");
  const file = existsSync(`${cleanPath}.ts`)
    ? `${cleanPath}.ts`
    : existsSync(`${cleanPath}.tsx`)
      ? `${cleanPath}.tsx`
      : cleanPath;
  const dir = resolve(file, "..");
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
    // A stylesheet first: it is a relative path too, and transpiling one as
    // TypeScript fails with a bare syntax error.
    if (request.endsWith(".css")) return {};
    /*
     * Resolved against the importing file's own directory, not the test's.
     * The renderer modules import across their own tree ("../../lib/toast"),
     * and a loader that only followed "./" siblings reported those as missing
     * modules the moment a panel was moved into a subfolder.
     */
    if (request.startsWith("./") || request.startsWith("../")) {
      return loadFile(resolve(dir, request));
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(request) as Record<string, unknown>;
  };
  // eslint-disable-next-line no-new-func
  new Function("exports", "module", "require", js)(module.exports, module, req);
  return module.exports;
};

/** Transpile one renderer module by name, from the projects folder. */
const load = (name: string): Record<string, unknown> => loadFile(resolve(RENDERER, name));

const loadHardeningFormatter = () => {
  const mod = load("hardeningFormat");
  if (typeof mod.formatHardeningTextLines !== "function") {
    throw new Error("formatHardeningTextLines is not exported");
  }
  if (typeof mod.wilsonIntervalsOverlap !== "function") {
    throw new Error("wilsonIntervalsOverlap is not exported");
  }
  if (typeof mod.formatHardeningStopReason !== "function") {
    throw new Error("formatHardeningStopReason is not exported");
  }
  return mod as {
    formatHardeningTextLines: (report: unknown) => string[];
    wilsonIntervalsOverlap: (before: unknown, after: unknown) => boolean;
    formatHardeningStopReason: (reason: string) => string;
  };
};

const sampleReport = {
  candidateId: "c1",
  candidateTitle: "Clinic subscription tier",
  attempted: true,
  stoppedBecause: "complete",
  subsystems: [
    {
      subsystem: "unitEconomics",
      label: "Unit economics",
      trigger: "Worst-case corner broke (risky; corner.held is false).",
      beforeCorner: {
        factors: { cac: 1.5, churn: 1.6 },
        verdict: "risky",
        held: false,
      },
      beforeSample: {
        seed: 20260901,
        trials: 64,
        held: 49,
        broke: 15,
        share: 0.765625,
        wilsonLow: 0.6487,
        wilsonHigh: 0.8525,
        label: "share of sampled combinations within these ranges",
      },
      afterCorner: {
        factors: { cac: 1.5, churn: 1.6 },
        verdict: "healthy",
        held: true,
      },
      afterSample: {
        seed: 20260901,
        trials: 64,
        held: 62,
        broke: 2,
        share: 0.96875,
        wilsonLow: 0.893,
        wilsonHigh: 0.9914,
        label: "share of sampled combinations within these ranges",
      },
      attempts: [
        {
          lever: "trim-cac",
          label: "Reduce clinic onboarding CAC by 10%",
          variable: "unitEconomics.cac",
          from: 360,
          to: 324,
          corner: {
            factors: { cac: 1.5, churn: 1.6 },
            verdict: "risky",
            held: false,
          },
          sample: {
            seed: 20260901,
            trials: 64,
            held: 53,
            broke: 11,
            share: 0.828125,
            wilsonLow: 0.7179,
            wilsonHigh: 0.9012,
            label: "share of sampled combinations within these ranges",
          },
          verdict: "rejected",
          reason: "Corner still breaks and 95% Wilson intervals overlap.",
          intervalsOverlap: true,
        },
        {
          lever: "raise-monthly-price",
          label: "Raise clinic subscription price from £45/mo to £55/mo",
          variable: "unitEconomics.pricePerMonth",
          from: 45,
          to: 55,
          corner: {
            factors: { cac: 1.5, churn: 1.6 },
            verdict: "healthy",
            held: true,
          },
          sample: {
            seed: 20260901,
            trials: 64,
            held: 62,
            broke: 2,
            share: 0.96875,
            wilsonLow: 0.893,
            wilsonHigh: 0.9914,
            label: "share of sampled combinations within these ranges",
          },
          verdict: "kept",
          reason: "Corner flipped to held and 95% Wilson intervals separated.",
          intervalsOverlap: false,
        },
      ],
      kept: {
        lever: "raise-monthly-price",
        label: "Raise clinic subscription price from £45/mo to £55/mo",
        variable: "unitEconomics.pricePerMonth",
        from: 45,
        to: 55,
        corner: {
          factors: { cac: 1.5, churn: 1.6 },
          verdict: "healthy",
          held: true,
        },
        sample: {
          seed: 20260901,
          trials: 64,
          held: 62,
          broke: 2,
          share: 0.96875,
          wilsonLow: 0.893,
          wilsonHigh: 0.9914,
          label: "share of sampled combinations within these ranges",
        },
        reason: "Corner flipped to held and 95% Wilson intervals separated.",
      },
      labCalls: 130,
    },
  ],
};

describe("hardeningFormat", () => {
  it("returns no lines when report is missing", () => {
    const { formatHardeningTextLines } = loadHardeningFormatter();
    expect(formatHardeningTextLines(undefined)).toEqual([]);
  });

  it("formats trigger, before -> after corner and share with Wilson intervals, and copy rules", () => {
    const { formatHardeningTextLines } = loadHardeningFormatter();
    const lines = formatHardeningTextLines(sampleReport);
    const joined = lines.join("\n");

    expect(joined).toContain("computational prediction, not a tested build");
    expect(joined).toContain("Worst-case corner broke");
    expect(joined).toContain("risky");
    expect(joined).toContain("healthy");
    expect(joined).toContain("share of sampled combinations within these ranges");
    expect(joined).toContain("64.9%");
    expect(joined).toContain("85.3%");
    expect(joined).toContain("89.3%");
    expect(joined).toContain("99.1%");
    expect(joined).toContain("not shown to help");
    expect(joined).toContain("kept");
    expect(joined).toContain("not kept");
  });

  it("detects overlapping vs separated Wilson intervals", () => {
    const { wilsonIntervalsOverlap } = loadHardeningFormatter();
    expect(
      wilsonIntervalsOverlap(
        { wilsonLow: 0.6487, wilsonHigh: 0.8525 },
        { wilsonLow: 0.7179, wilsonHigh: 0.9012 }
      )
    ).toBe(true);
    expect(
      wilsonIntervalsOverlap(
        { wilsonLow: 0.6487, wilsonHigh: 0.8525 },
        { wilsonLow: 0.893, wilsonHigh: 0.9914 }
      )
    ).toBe(false);
  });

  it("says each stop reason plainly", () => {
    const { formatHardeningTextLines, formatHardeningStopReason } = loadHardeningFormatter();

    expect(formatHardeningStopReason("budget")).toMatch(/time budget/i);
    expect(formatHardeningStopReason("cancelled")).toMatch(/cancel/i);
    expect(formatHardeningStopReason("nothing-to-harden")).toMatch(/nothing to harden/i);
    expect(formatHardeningStopReason("no-lever")).toMatch(/no .*lever/i);

    const nothingLines = formatHardeningTextLines({
      candidateId: "c2",
      candidateTitle: "Sturdy beam",
      attempted: false,
      subsystems: [],
      stoppedBecause: "nothing-to-harden",
    }).join("\n");
    expect(nothingLines).toMatch(/nothing to harden/i);

    const noLeverLines = formatHardeningTextLines({
      candidateId: "c3",
      candidateTitle: "Small molecule",
      attempted: false,
      subsystems: [],
      stoppedBecause: "no-lever",
      noLever: { domain: "drug", why: "Docking has no single-number design lever." },
    }).join("\n");
    expect(noLeverLines).toContain("drug");
    expect(noLeverLines).toContain("Docking has no single-number design lever.");

    const budgetLines = formatHardeningTextLines({
      candidateId: "c4",
      candidateTitle: "Mast",
      attempted: true,
      subsystems: [],
      stoppedBecause: "budget",
      notReached: ["circuit"],
    }).join("\n");
    expect(budgetLines).toMatch(/time budget/i);
    expect(budgetLines).toContain("circuit");
  });

  it("counts held against judged trials when the lab refuses draws", () => {
    const { formatHardeningTextLines } = loadHardeningFormatter();
    const reportWithRefusals = {
      ...sampleReport,
      subsystems: [
        {
          ...sampleReport.subsystems[0],
          beforeSample: {
            seed: 42,
            trials: 40,
            held: 3,
            broke: 27,
            notRun: 10,
            share: 0.1,
            wilsonLow: 0.034599,
            wilsonHigh: 0.256214,
            label: "share of sampled combinations within these ranges",
          },
        },
      ],
    };
    const joined = formatHardeningTextLines(reportWithRefusals).join("\n");
    expect(joined).toContain("3/30");
    expect(joined).not.toContain("3/40");
    expect(joined).toContain("10 refused by the lab");
  });

  it("includes hardening lines in JobExport markdown and HardeningPanel markup", () => {
    const { formatJobMarkdown } = load("JobExport") as {
      formatJobMarkdown: (
        job: unknown,
        variation?: unknown,
        redesign?: unknown,
        redesignPath?: unknown,
        explorer?: unknown,
        margin?: unknown,
        stressMix?: unknown,
        hardening?: unknown
      ) => string;
    };
    const md = formatJobMarkdown(
      {
        id: "job-h1",
        projectId: "p1",
        status: "done",
        startedAt: "2026-12-17T00:00:00.000Z",
        endedAt: "2026-12-17T00:01:00.000Z",
        stages: { explore: "done" },
        logs: [],
      },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      sampleReport
    );
    expect(md).toContain("not shown to help");
    expect(md).toContain("computational prediction, not a tested build");
    expect(md).toContain("share of sampled combinations within these ranges");

    const { HardeningPanel } = load("HardeningPanel") as {
      HardeningPanel: (props: unknown) => unknown;
    };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { renderToStaticMarkup } = require("react-dom/server") as {
      renderToStaticMarkup: (node: unknown) => string;
    };
    const html = renderToStaticMarkup(HardeningPanel({ hardening: sampleReport }));
    expect(html).toContain("not shown to help");
    expect(html).toContain("computational prediction, not a tested build");
    expect(html).toContain("share of sampled combinations within these ranges");
  });
});
