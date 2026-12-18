// Honesty sweep over everything the Simulator Lab work touched: the
// simulator-lab feature, ProjectResult.tsx and App.tsx. Each rule is probed
// with real rendered inputs, including the malformed ones a source behind IPC
// could send.
import { describe, expect, it } from "@jest/globals";
import React from "react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { byClass, findAll, hasClass, kids, render, text, type El } from "./html";
import { SimulatorLabView } from "../src/features/simulator-lab/SimulatorLab";
import { createMockSimLabSource } from "../src/features/simulator-lab/mockSimLabSource";
import type { SimLabStatus, SimLabTarget } from "../src/features/simulator-lab/simlabContract";
import { ProjectResult } from "../src/features/projects/ProjectResult";
import { project, report } from "./fixtures/result";

const AT = "2026-12-18T10:00:00Z";

// A mock run taken to its end (or to `ticks`), as a status the view renders.
const runTo = (ticks = 40): { s: SimLabStatus; targets: SimLabTarget[] } => {
  let clock = Date.parse(AT);
  let fn = null as (() => void) | null;
  const source = createMockSimLabSource({ now: () => clock, scheduler: { set: (f) => ((fn = f), 1), clear: () => (fn = null) }, tickMs: 1000 });
  const off = source.subscribe(() => undefined);
  for (let i = 0; i < ticks; i++) {
    clock += 1000;
    fn?.();
  }
  const s = source.getStatus();
  off();
  return { s, targets: source.job.targets };
};
const view = (s: SimLabStatus, targets: SimLabTarget[]) => render(<SimulatorLabView status={s} targets={targets} />);

// Every measured value the panel shows, with what sits beside it.
const valuesShown = (tree: El) =>
  findAll(tree, (n) => kids(n).some((k) => hasClass(k, "simlab__value"))).map((holder) => ({
    holder,
    value: text(kids(holder).find((k) => hasClass(k, "simlab__value"))!),
    source: kids(holder).find((k) => hasClass(k, "simlab__provenance")),
  }));
const everyValueHasLabAndRun = (tree: El) => {
  const shown = valuesShown(tree);
  for (const v of shown) expect([v.value, v.source && text(v.source)]).toEqual([v.value, expect.stringMatching(/^from \S+, run \S+$/)]);
  return shown;
};

describe("Simulator Lab honesty sweep", () => {
  // Rule 1: no path renders a measured value without its lab and run, and a
  // value with no provenance renders as "not measured: <reason>".
  it("renders a value without a full lab and run as 'not measured: <reason>' on every path", () => {
    const { s: base, targets } = runTo();
    const i = base.bestSoFar!.attemptIndex;
    const good = { lab: "fea-static", runId: "probe-run", at: AT };
    const cases: Array<[string, Record<string, unknown>]> = [
      ["value null", { value: null, provenance: good }],
      ["value undefined", { value: undefined, provenance: good }],
      ["value missing", { provenance: good }],
      ["value NaN", { value: Number.NaN, provenance: good }],
      ["value Infinity", { value: Number.POSITIVE_INFINITY, provenance: good }],
      ["value a string", { value: "987.5", provenance: good }],
      ["provenance missing", { value: 987.5 }],
      ["provenance null", { value: 987.5, provenance: null }],
      ["provenance a plain string", { value: 987.5, provenance: "fea-static said so" }],
      ["run missing", { value: 987.5, provenance: { lab: "fea-static", at: AT } }],
      ["run empty", { value: 987.5, provenance: { lab: "fea-static", runId: "", at: AT } }],
      ["run blank", { value: 987.5, provenance: { lab: "fea-static", runId: "   ", at: AT } }],
      ["run not text", { value: 987.5, provenance: { lab: "fea-static", runId: 7, at: AT } }],
      ["lab missing", { value: 987.5, provenance: { runId: "probe-run", at: AT } }],
      ["lab empty", { value: 987.5, provenance: { lab: "", runId: "probe-run", at: AT } }],
      ["lab blank", { value: 987.5, provenance: { lab: "  ", runId: "probe-run", at: AT } }],
    ];
    for (const [name, patch] of cases) {
      const s = structuredClone(base);
      const m = s.attempts[i]!.measurements.find((x) => x.name === "peak stress")!;
      const probe = { name: "peak stress", unit: "MPa", ...patch };
      if (!("value" in patch)) delete (probe as { value?: unknown }).value;
      Object.keys(m).forEach((k) => delete (m as unknown as Record<string, unknown>)[k]);
      Object.assign(m, probe);
      const tree = view(s, targets);
      const all = text(tree);
      // The number never appears, and neither does a placeholder for one.
      expect([name, all.includes("987.5")]).toEqual([name, false]);
      expect([name, /\bNaN\b|Infinity|undefined|\bnull\b/.test(all)]).toEqual([name, false]);
      // Every value that is shown has its lab and run beside it.
      everyValueHasLabAndRun(tree);
      // The attempt's own row reads "not measured: <reason>".
      const attempt = findAll(byClass(tree, "simlab__attempts")!, (n) => hasClass(n, "simlab__attempt"))[s.attempts.length - 1 - i]!;
      const row = findAll(attempt, (n) => hasClass(n, "simlab__measurement")).find((r) => text(r).startsWith("peak stress"))!;
      expect([name, hasClass(row, "simlab__measurement--not-measured")]).toEqual([name, true]);
      expect([name, text(row)]).toEqual([name, expect.stringMatching(/^peak stress not measured: \S/)]);
      // Best so far does not score it.
      const best = findAll(byClass(tree, "simlab__best")!, (n) => hasClass(n, "simlab__target")).find((r) => text(r).startsWith("peak stress"))!;
      expect([name, hasClass(best, "simlab__target--not-measured")]).toEqual([name, true]);
    }
  });

  // Rule 2: a missing or unavailable lab is never scored silently and never
  // gets a number.
  it("never gives a number to a lab the run lists as not available, or to a lab it does not list at all", () => {
    const { s: base, targets } = runTo();
    const i = base.bestSoFar!.attemptIndex;
    const cases: Array<[string, string, RegExp]> = [
      ["listed as not available", "cost-model", /^unit cost : not measured: .*Unit cost.*not available.*no supplier quotes configured/],
      ["not listed at all", "ghost-lab", /^unit cost : not measured: .*ghost-lab.*not one of the labs available/],
    ];
    for (const [name, lab, reads] of cases) {
      const s = structuredClone(base);
      // Peak stress and mass already meet their targets in this attempt, so a
      // cost number would complete the set and claim success.
      s.attempts[i]!.measurements = s.attempts[i]!.measurements.map((m) =>
        m.name === "unit cost" ? { name: "unit cost", value: 3.1, unit: "USD", provenance: { lab, runId: "quote-7", at: AT } } : m,
      );
      const tree = view(s, targets);
      expect([name, text(tree).includes("3.1")]).toEqual([name, false]);
      everyValueHasLabAndRun(tree);
      const best = byClass(tree, "simlab__best")!;
      const costRow = findAll(best, (n) => hasClass(n, "simlab__target")).find((r) => text(r).startsWith("unit cost"))!;
      expect([name, hasClass(costRow, "simlab__target--not-measured")]).toEqual([name, true]);
      expect([name, text(costRow)]).toEqual([name, expect.stringMatching(reads)]);
      // Not scored silently: no claim that every target is met, and the run says no way was found.
      expect([name, text(best)]).toEqual([name, expect.not.stringMatching(/meets every target/)]);
      expect([name, byClass(best, "simlab__no-way") !== undefined]).toEqual([name, true]);
      // The archive cell for that attempt, if it holds unit cost, is not measured either.
      for (const td of findAll(tree, (n) => n.attrs["data-blocker"] === "unit cost")) {
        expect([name, td.attrs["data-state"]]).not.toEqual([name, "measured"]);
      }
    }
  });

  it("names the missing lab when a target was never measured, and never shows it as zero or met", () => {
    const { s, targets } = runTo();
    const tree = view(s, targets);
    const best = byClass(tree, "simlab__best")!;
    const costRow = findAll(best, (n) => hasClass(n, "simlab__target")).find((r) => text(r).startsWith("unit cost"))!;
    expect(text(costRow)).toMatch(/^unit cost : not measured: cost lab not available: no supplier quotes configured/);
    expect(text(costRow)).not.toMatch(/\b0\b|\bmet\b/);
    const missing = byClass(tree, "simlab__labs--missing")!;
    expect(text(missing)).toContain("Unit cost - no supplier quotes configured");
  });

  // Rule 3: "predicted, never made" stays on every invented candidate.
  it("keeps 'predicted, never made' on every screened-out candidate, however the source sends it", () => {
    const { s: base, targets } = runTo();
    expect(base.screeningRejections.length).toBeGreaterThan(0);
    const variants: Array<[string, Record<string, unknown>]> = [
      ["as sent", {}],
      ["change missing", { change: undefined }],
      ["change empty", { change: "" }],
      ["reason missing", { reason: undefined }],
      ["margin missing", { predictedMargin: undefined }],
    ];
    for (const [name, patch] of variants) {
      const s = structuredClone(base);
      s.screeningRejections = s.screeningRejections.map((r) => ({ ...r, ...patch }) as typeof r);
      const tree = view(s, targets);
      const items = findAll(byClass(tree, "simlab__screened")!, (n) => hasClass(n, "simlab__rejection"));
      expect([name, items.length]).toEqual([name, s.screeningRejections.length]);
      for (const li of items) {
        expect([name, text(byClass(li, "simlab__predicted-label")!)]).toEqual([name, "predicted, never made"]);
        expect([name, findAll(li, (n) => hasClass(n, "simlab__value")).length]).toEqual([name, 0]);
      }
    }
  });

  // Rule 4: the panel says plainly when no way was found.
  it("says plainly that no way was found when the run ends without meeting every target, and not before", () => {
    const NO_WAY = "No way was found to meet every target with measured results before the run ended.";
    const ended = runTo();
    expect(ended.s.state).toBe("stopped");
    expect(text(byClass(byClass(view(ended.s, ended.targets), "simlab__best")!, "simlab__no-way")!)).toBe(NO_WAY);
    // Ended early with no attempts at all.
    const empty = structuredClone(ended.s);
    empty.attempts = [];
    empty.bestSoFar = null;
    expect(text(byClass(byClass(view(empty, ended.targets), "simlab__best")!, "simlab__no-way")!)).toBe(NO_WAY);
    // Still running: it does not say so yet.
    const running = runTo(3);
    expect(running.s.state).toBe("running");
    expect(byClass(view(running.s, running.targets), "simlab__no-way")).toBeUndefined();
  });

  // Rule 5: licence wording in anything touched is exactly the one phrase, and
  // never "open source" in any casing.
  it("uses only the exact licence phrase, and never 'open source', in every touched file and on the rendered pages", () => {
    const PHRASE = "source-available (FSL-1.1, converts to MIT after two years)";
    const src = join(__dirname, "../src");
    const dir = join(src, "features/simulator-lab");
    const files = [
      ...readdirSync(dir).map((f) => join(dir, f)),
      join(src, "features/projects/ProjectResult.tsx"),
      join(src, "App.tsx"),
    ];
    expect(files.length).toBeGreaterThanOrEqual(8);
    const { s, targets } = runTo();
    const pages: Array<[string, string]> = [
      ["Simulator Lab panel", text(view(s, targets))],
      ...["Hold", "No-go"].map((verdict): [string, string] => [
        `${verdict} result page`,
        text(
          render(
            <ProjectResult
              project={project}
              initialReport={{ ...report, payload: { ...report.payload, decision: { ...report.payload.decision, verdict } } } as typeof report}
              onBack={() => undefined}
              onEditIdea={() => undefined}
              onRunAgain={() => undefined}
              onRunScenarios={() => undefined}
              onOpenReport={() => undefined}
              onOpenWorkshop={() => undefined}
              onOpenSettings={() => undefined}
              onOpenSimulatorLab={() => undefined}
            />,
          ),
        ),
      ]),
    ];
    const texts: Array<[string, string]> = [...files.map((f): [string, string] => [f, readFileSync(f, "utf8")]), ...pages];
    for (const [where, body] of texts) {
      expect([where, /open[\s_-]*source/i.test(body)]).toEqual([where, false]);
      // Any licence wording left once the exact phrase is taken out is wrong wording.
      const rest = body.split(PHRASE).join("");
      expect([where, rest.match(/licen[cs]e|FSL|source[\s-]?available|\bMIT\b/i)?.[0] ?? null]).toEqual([where, null]);
    }
  });
});

describe("Simulator Lab review gaps", () => {
  const bestSection = (tree: El) => byClass(tree, "simlab__best")!;

  // (1) A rejected attempt is never announced as meeting every target.
  it("never announces a rejected attempt as meeting every target; says it met them but was rejected, and why", () => {
    const { s: base, targets } = runTo();
    const s = structuredClone(base);
    // The cost lab is available in this run, so a measured cost can count.
    s.labs = {
      available: [...s.labs.available, { id: "cost-model", name: "Unit cost" }],
      notAvailable: s.labs.notAvailable.filter((l) => l.id !== "cost-model"),
    };
    const i = base.bestSoFar!.attemptIndex;
    const met = s.attempts[i]!;
    met.measurements = met.measurements.map((m) =>
      m.name === "unit cost" ? { name: "unit cost", value: 3.5, unit: "USD", provenance: { lab: "cost-model", runId: "quote-7", at: AT } } : m,
    );
    met.decision = "rejected";
    met.reason = "Needs a new mould, so it was set aside";
    // The best kept attempt is now an earlier one that misses peak stress.
    const keptBefore = s.attempts.map((a, k) => (a.decision === "kept" && k < i ? k : -1)).filter((k) => k >= 0).pop()!;
    s.bestSoFar = { ...s.bestSoFar!, attemptIndex: keptBefore };
    const best = bestSection(view(s, targets));
    expect(text(best)).not.toMatch(/meets every target/);
    expect(byClass(best, "simlab__found")).toBeUndefined();
    const note = byClass(best, "simlab__met-rejected");
    expect(note).toBeDefined();
    expect(text(note!)).toBe(`Attempt ${i + 1} met every target but was rejected: Needs a new mould, so it was set aside.`);
    // The run ended and no kept attempt meets every target, and it says so.
    expect(text(byClass(best, "simlab__no-way")!)).toBe("The run ended with no kept attempt meeting every target.");
  });

  it("still announces a kept attempt that meets every target", () => {
    const { s: base, targets } = runTo();
    const s = structuredClone(base);
    s.labs = {
      available: [...s.labs.available, { id: "cost-model", name: "Unit cost" }],
      notAvailable: s.labs.notAvailable.filter((l) => l.id !== "cost-model"),
    };
    const i = base.bestSoFar!.attemptIndex;
    s.attempts[i]!.measurements = s.attempts[i]!.measurements.map((m) =>
      m.name === "unit cost" ? { name: "unit cost", value: 3.5, unit: "USD", provenance: { lab: "cost-model", runId: "quote-7", at: AT } } : m,
    );
    expect(s.attempts[i]!.decision).toBe("kept");
    const best = bestSection(view(s, targets));
    expect(text(byClass(best, "simlab__found")!)).toBe(`Attempt ${i + 1} meets every target.`);
    expect(byClass(best, "simlab__met-rejected")).toBeUndefined();
    expect(byClass(best, "simlab__no-way")).toBeUndefined();
  });

  // (2) A non-finite number with a valid lab and run says so.
  it("renders NaN or Infinity with a valid lab and run as 'not measured: value not a finite number' on every path", () => {
    const { s: base, targets } = runTo();
    const i = base.bestSoFar!.attemptIndex;
    for (const [name, value] of [["NaN", Number.NaN], ["Infinity", Number.POSITIVE_INFINITY], ["-Infinity", Number.NEGATIVE_INFINITY]] as const) {
      const s = structuredClone(base);
      s.attempts[i]!.measurements = s.attempts[i]!.measurements.map((m) =>
        m.name === "peak stress" ? { name: "peak stress", value, unit: "MPa", provenance: { lab: "fea-static", runId: "probe-run", at: AT } } : m,
      );
      const tree = view(s, targets);
      const attempt = findAll(byClass(tree, "simlab__attempts")!, (n) => hasClass(n, "simlab__attempt"))[s.attempts.length - 1 - i]!;
      const row = findAll(attempt, (n) => hasClass(n, "simlab__measurement")).find((r) => text(r).startsWith("peak stress"))!;
      expect([name, text(row)]).toEqual([name, "peak stress not measured: value not a finite number"]);
      const target = findAll(bestSection(tree), (n) => hasClass(n, "simlab__target")).find((r) => text(r).startsWith("peak stress"))!;
      expect([name, text(target)]).toEqual([name, expect.stringMatching(/^peak stress : not measured: value not a finite number/)]);
      expect([name, /no provenance recorded/.test(text(row) + text(target))]).toEqual([name, false]);
      expect([name, /\bNaN\b|Infinity/.test(text(tree))]).toEqual([name, false]);
    }
  });

  // (3) An ended run with no targets says plainly that nothing could be judged.
  it("says plainly that no targets were set when a run ends without any, so nothing could be judged", () => {
    const { s } = runTo();
    expect(s.state).toBe("stopped");
    const best = bestSection(view(s, []));
    expect(text(byClass(best, "simlab__no-targets")!)).toBe("The run ended with no targets set, so nothing could be judged.");
    expect(text(best)).not.toMatch(/meets every target|No way was found/);
    // While a run is still going it does not say the run ended.
    const running = runTo(3);
    expect(running.s.state).toBe("running");
    expect(byClass(bestSection(view(running.s, [])), "simlab__no-targets")).toBeUndefined();
  });
});
