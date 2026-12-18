// Journey: from a saved No-go (or Hold) result, through the real App, the
// person clicks "Open the Simulator Lab" on the result page and lands on the
// Simulator Lab panel: an attempt in flight, the labs available and not
// available, the archive grid, and a way back to the result. A Go result
// offers no such button.
import { afterEach, describe, expect, it, jest } from "@jest/globals";
import React from "react";
import { drive, startApp, walkAll } from "./appHarness";
import { byClass, find, findAll, hasClass, kids, render, text, type El } from "./html";
import { formatCap, formatRunState } from "../src/features/simulator-lab/simlabFormat";
import { report } from "./fixtures/result";
import type { SimLabSource } from "../src/features/simulator-lab/simlabContract";

type Report = typeof report;
type Element = { type: unknown; props: Record<string, any> };
const withVerdict = (verdict: string): Report =>
  ({ ...report, payload: { ...report.payload, decision: { ...report.payload.decision, verdict } } }) as Report;
const nameOf = (e: Element) => (e.type as { name?: string })?.name;
const P = { id: "p1", name: "Solar vaccine cooler", createdAt: "", updatedAt: "", draftUpdatedAt: "x", lastRunAt: "2026-12-10T14:30:00.000Z" };
// The mock's own pace, as the App creates it.
const TICK_MS = 1500;

// Opens the project in the real App, which loads its saved report, and
// renders the result page the person sees.
const openResult = async (verdict: string) => {
  const app = await startApp({ projects: [P], reports: { [P.id]: withVerdict(verdict) } });
  await app.act(() => app.sidebar().props.onOpenProject(P));
  expect(nameOf(app.page())).toBe("ProjectResult");
  const result = await drive(app.page());
  const html = render(result.tree() as React.ReactElement);
  // The page finished loading the saved report rather than showing an error.
  expect(byClass(html, "summary-card")).toBeDefined();
  return { app, result, html };
};
const actionButtons = (html: El) =>
  findAll(byClass(byClass(html, "summary-card")!, "summary-card__controls")!, (n) => n.tag === "button").map(text);
const labButton = (elements: Element[]) =>
  elements.find((e) => e.type === "button" && e.props.children === "Open the Simulator Lab");

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

const opensALab = async (verdict: "No-go" | "Hold", nextTo: string) => {
  const { app, result, html } = await openResult(verdict);
  expect(text(byClass(html, "summary-card")!)).toContain(verdict);
  // The button sits in the result's action area, straight after its neighbour.
  const buttons = actionButtons(html);
  expect(buttons.slice(buttons.indexOf(nextTo), buttons.indexOf(nextTo) + 2)).toEqual([nextTo, "Open the Simulator Lab"]);

  // The mock runs on timers; fake them (but not the harness's own waits)
  // before the click creates the source.
  jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask"] });
  const button = labButton(result.elements());
  expect(button).toBeDefined();
  await app.act(() => button!.props.onClick());

  const page = app.page();
  expect(nameOf(page)).toBe("SimulatorLabPage");
  const source = page.props.source as SimLabSource;
  // SimulatorLabPage has no hooks: call it to reach the SimulatorLab it renders.
  const shell = (page.type as (p: unknown) => React.ReactElement)(page.props);
  const lab = (function findPanel(el: unknown): Element | undefined {
    if (Array.isArray(el)) for (const c of el) { const f = findPanel(c); if (f) return f; }
    if (el && typeof el === "object" && "props" in el) {
      const e = el as Element;
      if (nameOf(e) === "SimulatorLab") return e;
      return findPanel(e.props.children);
    }
    return undefined;
  })(shell)!;
  expect(lab).toBeDefined();
  expect(lab.props.source).toBe(source);

  // The panel subscribes, and the run gets going: attempt 1 is made and
  // attempt 2 is in flight.
  const panel = await drive(lab);

  // Before the first tick: the job is in a startable state, shown as it is.
  const start = source.getStatus();
  expect(["idle", "running"]).toContain(start.state);
  expect(start.stoppedBecause).toBeNull();
  expect(start.attempts).toEqual([]);
  const startTree = render(panel.tree() as React.ReactElement);
  expect(text(byClass(startTree, "simlab__state")!)).toBe(formatRunState(start.state, start.stoppedBecause));
  expect(text(byClass(byClass(startTree, "simlab__header")!, "simlab__flight")!)).toBe("No attempt in flight");
  // Its caps are reported: the controls follow them, and each limit is shown in full.
  const caps = source.caps();
  const controlsAt = (t: El) => byClass(t, "simlab__controls")!;
  const control = (t: El, action: string) => find(controlsAt(t), (n) => n.tag === "button" && n.attrs["data-action"] === action)!;
  expect("disabled" in control(startTree, "pause").attrs).toBe(!(caps.canPause && start.state === "running"));
  expect("disabled" in control(startTree, "stop").attrs).toBe(!caps.canStop);
  const limit = (t: El, f: string) => text(find(controlsAt(t), (n) => n.attrs["data-budget"] === f)!);
  expect(limit(startTree, "wallClock").endsWith(` of ${formatCap(start.budget.limits.wallClockMs)}`)).toBe(true);
  expect(limit(startTree, "modelCalls").endsWith(` of ${start.budget.limits.modelCalls}`)).toBe(true);
  expect(limit(startTree, "maxAttempts").endsWith(` of ${start.budget.limits.maxAttempts}`)).toBe(true);

  jest.advanceTimersByTime(3 * TICK_MS);
  await panel.settle();
  const status = source.getStatus();
  expect(status.inFlight).not.toBeNull();
  const tree = render(panel.tree() as React.ReactElement);

  // The panel says plainly that it runs on the mock until the labs are connected.
  expect(text(byClass(tree, "simlab__mock-note")!)).toMatch(/^Running on a mock source\./);
  const header = byClass(tree, "simlab__header")!;
  expect(header).toBeDefined();
  const flight = byClass(header, "simlab__flight")!;
  expect(text(byClass(flight, "simlab__flight-label")!)).toBe("Attempt in flight");
  expect(text(flight)).toContain(`Changing: ${status.inFlight!.change}`);
  expect(text(flight)).toContain(`Why: ${status.inFlight!.why}`);

  const available = byClass(header, "simlab__labs--available")!;
  expect(text(available)).toContain("Labs available this run");
  expect(status.labs.available.length).toBeGreaterThan(0);
  for (const l of status.labs.available) expect(text(available)).toContain(l.name);
  const missing = byClass(header, "simlab__labs--missing")!;
  expect(text(missing)).toContain("Labs not available this run");
  expect(status.labs.notAvailable.length).toBeGreaterThan(0);
  for (const l of status.labs.notAvailable) expect(text(missing)).toContain(`${l.name} - ${l.reason}`);

  const archive = byClass(tree, "simlab__archive")!;
  const grid = find(archive, (n) => n.tag === "table" && hasClass(n, "simlab__grid"))!;
  expect(grid).toBeDefined();
  // No fabricated measurement: every value shown has its lab and run, and
  // the unit cost, whose lab is not available, has no number.
  const shown = findAll(tree, (n) => kids(n).some((k) => hasClass(k, "simlab__value")));
  expect(shown.length).toBeGreaterThan(0);
  for (const h of shown) {
    const from = kids(h).find((k) => hasClass(k, "simlab__provenance"));
    expect(from && text(from)).toMatch(/^from \S+, run \S+$/);
  }
  const costRow = findAll(byClass(tree, "simlab__best")!, (n) => hasClass(n, "simlab__target")).find((r) => text(r).startsWith("unit cost"))!;
  expect(hasClass(costRow, "simlab__target--not-measured")).toBe(true);
  expect(text(costRow)).toMatch(/^unit cost : not measured: \S/);

  const cells = findAll(grid, (n) => typeof n.attrs["data-state"] === "string");
  expect(cells.length).toBe(status.archive.blockers.length * status.archive.columns.length);
  expect(cells.some((c) => c.attrs["data-state"] === "measured")).toBe(true);

  // The page shell around the panel: says it is a sample, and has a way back.
  const pageHtml = render(page as React.ReactElement);
  expect(byClass(pageHtml, "simlab-page__sample")).toBeDefined();
  const back = find(pageHtml, (n) => n.tag === "button" && hasClass(n, "back-link"))!;
  expect(text(back)).toBe("Back to result");
  expect(back.attrs["aria-label"]).toBe(`Back to the result for ${P.name}`);
  // Click the real Back button the page rendered, not the page's prop.
  const backButton = walkAll(shell).find((e) => e.type === "button" && e.props.className === "back-link");
  expect(backButton).toBeDefined();
  await app.act(() => backButton!.props.onClick());
  expect(nameOf(app.page())).toBe("ProjectResult");
  expect(app.page().props.project.id).toBe(P.id);
};

describe("a No-go opens a lab", () => {
  it("a No-go result's 'Open the Simulator Lab' opens the panel, with a way back", async () => {
    // No-go has no "Open the workshop"; the button follows "Change the idea".
    await opensALab("No-go", "Change the idea");
  });

  it("a Hold result does the same, next to 'Open the workshop'", async () => {
    await opensALab("Hold", "Open the workshop");
  });

  it("a Go result has no 'Open the Simulator Lab' button", async () => {
    const { result, html } = await openResult("Go");
    expect(text(byClass(html, "summary-card")!)).toContain("Go");
    expect(labButton(result.elements())).toBeUndefined();
    expect(actionButtons(html)).not.toContain("Open the Simulator Lab");
    expect(text(html)).not.toContain("Simulator Lab");
  });
});
