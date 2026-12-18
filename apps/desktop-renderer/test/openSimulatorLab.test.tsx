// "Open the Simulator Lab" on the result page: shown for Hold and No-go
// verdicts only, in the same action area as "Open the workshop", and it
// opens the Simulator Lab panel, which has a way back.
import { describe, expect, it } from "@jest/globals";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ProjectResult } from "../src/features/projects/ProjectResult";
import { startApp } from "./appHarness";
import { byClass, find, findAll, hasClass, kids, render, text, type El } from "./html";
import { project, report } from "./fixtures/result";

const noop = () => undefined;
type Report = typeof report;
const withDecision = (verdict: string, extra: Record<string, unknown> = {}): Report => ({
  ...report,
  payload: { ...report.payload, decision: { ...report.payload.decision, verdict, ...extra } },
} as Report);

const props = (initialReport: Report, onOpenSimulatorLab: () => void = noop) => ({
  project,
  initialReport,
  onBack: noop,
  onEditIdea: noop,
  onRunAgain: noop,
  onRunScenarios: noop,
  onOpenReport: noop,
  onOpenWorkshop: noop,
  onOpenSettings: noop,
  onOpenSimulatorLab,
});
const page = (r: Report) => render(<ProjectResult {...props(r)} />);
const controls = (tree: El) => byClass(byClass(tree, "summary-card")!, "summary-card__controls");
const labButton = (tree: El) => find(tree, (n) => n.tag === "button" && text(n) === "Open the Simulator Lab");

// Run ProjectResult as a function with a minimal hooks shim, as
// appHarness.ts runs App, to reach the real onClick on the button.
const internals = (React as any).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
const elementTree = (r: Report, onOpen: () => void) => {
  const state: unknown[] = [];
  let i = 0;
  const dispatcher = {
    useState: (init: unknown) => {
      const k = i++;
      if (!(k in state)) state[k] = typeof init === "function" ? (init as () => unknown)() : init;
      return [state[k], () => undefined];
    },
    useEffect: () => void i++,
    useLayoutEffect: () => void i++,
    useCallback: (f: unknown) => (i++, f),
    useMemo: (f: () => unknown) => (i++, f()),
    useRef: (v: unknown) => (i++, { current: v }),
    useContext: () => undefined,
  };
  const previous = internals.ReactCurrentDispatcher.current;
  internals.ReactCurrentDispatcher.current = dispatcher;
  try {
    return (ProjectResult as unknown as (p: unknown) => React.ReactElement)(props(r, onOpen));
  } finally {
    internals.ReactCurrentDispatcher.current = previous;
  }
};
const walk = (el: unknown, acc: Array<{ type: unknown; props: Record<string, any> }> = []) => {
  if (Array.isArray(el)) el.forEach((e) => walk(e, acc));
  else if (el && typeof el === "object" && "props" in el) {
    const e = el as { type: unknown; props: Record<string, any> };
    acc.push(e);
    for (const v of Object.values(e.props)) if (v && typeof v === "object") walk(v, acc);
  } else if (el && typeof el === "object") {
    // A plain object prop, such as SummaryCard's action, can hold elements.
    for (const v of Object.values(el)) if (v && typeof v === "object") walk(v, acc);
  }
  return acc;
};

describe("Open the Simulator Lab", () => {
  it("shows on a Hold verdict, right after 'Open the workshop' in the same action area", () => {
    const tree = page(withDecision("Hold"));
    const area = controls(tree)!;
    const buttons = kids(area).filter((n) => n.tag === "button");
    expect(buttons.map(text)).toEqual(["Open the workshop", "Open the Simulator Lab"]);
    const lab = buttons[1]!;
    expect(lab.attrs.type).toBe("button");
    expect(lab.attrs["aria-label"]).toBe(`Open the Simulator Lab to look for a way past this Hold for ${project.name}`);
    expect(lab.attrs.tabindex).toBeUndefined();
  });

  it("shows on a No-go verdict, in the same action area", () => {
    const tree = page(withDecision("No-go"));
    const buttons = kids(controls(tree)!).filter((n) => n.tag === "button");
    expect(buttons.map(text)).toEqual(["Change the idea", "Open the Simulator Lab"]);
    expect(buttons[1]!.attrs["aria-label"]).toBe(`Open the Simulator Lab to look for a way past this No-go for ${project.name}`);
  });

  it("does not show on a Go verdict or a result with no verdict", () => {
    const go = page(withDecision("Go"));
    expect(text(byClass(go, "summary-card")!)).toContain("Go");
    expect(labButton(go)).toBeUndefined();
    expect(text(go)).not.toContain("Simulator Lab");
    const none = page({
      ...report,
      payload: { ...report.payload, decision: { ...report.payload.decision, verdict: "" }, scorecard: { ...report.payload.scorecard, overall: Number.NaN } },
    } as Report);
    expect(labButton(none)).toBeUndefined();
  });

  it("still shows on Hold and No-go when there are no next steps", () => {
    for (const verdict of ["Hold", "No-go"]) {
      const tree = page(withDecision(verdict, { nextSteps: [] }));
      expect(labButton(controls(tree)!)).toBeDefined();
    }
  });

  it("calls the page's onOpenSimulatorLab when clicked", () => {
    let opened = 0;
    const els = walk(elementTree(withDecision("Hold"), () => (opened += 1)));
    const button = els.find((e) => e.type === "button" && e.props.children === "Open the Simulator Lab")!;
    expect(button).toBeDefined();
    button.props.onClick();
    expect(opened).toBe(1);
  });

  it("opens the Simulator Lab panel from the result page, and has a way back", async () => {
    const P = { id: "p1", name: "Self-watering planter", createdAt: "", updatedAt: "", draftUpdatedAt: "x", lastRunAt: "2026-12-10T14:30:00.000Z" };
    const app = await startApp({ projects: [P] });
    await app.act(() => app.sidebar().props.onOpenProject(P));
    expect((app.page().type as { name?: string }).name).toBe("ProjectResult");
    await app.act(() => app.page().props.onOpenSimulatorLab());
    const lab = app.page();
    expect((lab.type as { name?: string }).name).toBe("SimulatorLabPage");
    const tree = render(lab as React.ReactElement);
    expect(byClass(tree, "simlab")).toBeDefined();
    expect(byClass(tree, "simlab__header")).toBeDefined();
    const back = find(tree, (n) => n.tag === "button" && hasClass(n, "back-link"))!;
    expect(text(back)).toBe("Back to result");
    expect(back.attrs["aria-label"]).toBe(`Back to the result for ${P.name}`);
    // The mock is a sample, and the page says so rather than passing it off as this idea's results.
    expect(text(byClass(tree, "simlab-page__sample")!)).toBe(
      `Sample run. The Simulator Lab is not connected to the labs yet, so this shows a built-in example run, not results for ${P.name}.`,
    );
    await app.act(() => lab.props.onBack());
    expect((app.page().type as { name?: string }).name).toBe("ProjectResult");
  });

  it("adds no IPC and no 'open source' wording in the files it touches", () => {
    const src = join(__dirname, "../src");
    const files = ["App.tsx", "features/projects/ProjectResult.tsx", "features/simulator-lab/SimulatorLabPage.tsx"].map((f) =>
      readFileSync(join(src, f), "utf8"),
    );
    for (const f of files) expect(f).not.toMatch(/open[\s-]?source/i);
    expect(files[2]).not.toMatch(/window\.forge|ipcRenderer|contextBridge/);
  });

  it("leaves the existing result-page actions as they were", () => {
    const hold = findAll(controls(page(withDecision("Hold")))!, (n) => n.tag === "button");
    expect(hasClass(hold[0]!, "btn--primary")).toBe(true);
    expect(text(hold[0]!)).toBe("Open the workshop");
  });
});
