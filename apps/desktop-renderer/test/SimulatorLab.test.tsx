// The Simulator Lab panel shell: its header says what the run is doing and
// what it has used, it lists which labs this run has and which it does not,
// and it never shows a number a lab did not produce.
import { describe, expect, it } from "@jest/globals";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { byClass, find, findAll, hasClass, kids, render, text, type El } from "./html";
import { SimulatorLab, SimulatorLabView } from "../src/features/simulator-lab/SimulatorLab";
import { createMockSimLabSource, type MockScheduler, type MockScriptStep } from "../src/features/simulator-lab/mockSimLabSource";
import type {
  SimLabBudget,
  SimLabEvent,
  SimLabSource,
  SimLabStatus,
  SimLabScreeningRejection,
  SimLabTarget,
} from "../src/features/simulator-lab/simlabContract";
import type { BudgetField, SimLabRound } from "../src/features/simulator-lab/simlabFormat";

const DIR = join(__dirname, "../src/features/simulator-lab");

function mockRun(budget?: Partial<SimLabBudget>) {
  let clock = Date.parse("2026-12-18T10:00:00Z");
  let fn: (() => void) | null = null;
  const scheduler: MockScheduler = { set: (f) => ((fn = f), 1), clear: () => (fn = null) };
  const source = createMockSimLabSource({ now: () => clock, scheduler, tickMs: 1000, budget });
  source.subscribe(() => undefined);
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock += 1000;
      fn?.();
    }
  };
  return { source, tick };
}

const view = (status: SimLabStatus) => render(<SimulatorLabView status={status} />);
const header = (status: SimLabStatus) => text(byClass(view(status), "simlab__header")!);

describe("Simulator Lab header", () => {
  it("says plainly when no attempt is in flight, with nothing used yet", () => {
    const { source } = mockRun();
    const t = header(source.getStatus());
    expect(t).toMatch(/No attempt in flight/);
    expect(t).toMatch(/Elapsed 0 s/);
    expect(t).toMatch(/Attempts made 0/);
    expect(t).toMatch(/Wall-clock 0 s of 10 min/);
    expect(t).toMatch(/Model calls 0 of 40/);
    expect(t).toMatch(/Attempts 0 of 12/);
  });

  it("shows the attempt in flight: what is changing and why", () => {
    const { source, tick } = mockRun();
    tick(1);
    const s = source.getStatus();
    const t = header(s);
    expect(t).not.toMatch(/No attempt in flight/);
    expect(t).toContain(s.inFlight!.change);
    expect(t).toContain(s.inFlight!.why);
    expect(t).toMatch(/Model calls 2 of 40/);
  });

  it("counts attempts made and budget used as the run goes", () => {
    const { source, tick } = mockRun();
    tick(4); // two attempts done
    const t = header(source.getStatus());
    expect(t).toMatch(/Elapsed 4 s/);
    expect(t).toMatch(/Attempts made 2/);
    expect(t).toMatch(/Wall-clock 4 s of 10 min/);
    expect(t).toMatch(/Attempts 2 of 12/);
  });

  it("shows a stopped run as ended, with the reason, and nothing in flight", () => {
    const { source, tick } = mockRun();
    tick(30);
    const s = source.getStatus();
    expect(s.state).toBe("stopped");
    const t = header(s);
    expect(t).toMatch(/Run ended: no more candidates to try/);
    expect(t).toMatch(/No attempt in flight/);
    expect(t).toMatch(/Attempts made 6/);
  });

  it("shows a budget stop as ended, with the budget that ran out", () => {
    const { source, tick } = mockRun({ maxAttempts: 1 });
    tick(30);
    expect(header(source.getStatus())).toMatch(/Run ended: budget: max attempts reached/);
  });

  it("says when a run is paused", () => {
    const { source, tick } = mockRun();
    tick(1);
    source.pause();
    expect(header(source.getStatus())).toMatch(/Paused/);
  });
});

describe("Simulator Lab labs lists", () => {
  it("lists labs available and labs not available this run, each with its reason", () => {
    const { source } = mockRun();
    const tree = view(source.getStatus());
    const available = text(byClass(tree, "simlab__labs--available")!);
    const missing = text(byClass(tree, "simlab__labs--missing")!);
    expect(available).toMatch(/^Labs available this run/);
    expect(available).toContain("Static stress (FEA)");
    expect(available).toContain("Mass properties");
    expect(missing).toMatch(/^Labs not available this run/);
    expect(missing).toContain("Unit cost - no supplier quotes configured");
    expect(missing).toContain("Thermal - lab not installed");
  });

  it("shows any lab and reason it is given, e.g. a docking tool with no Windows build", () => {
    const { source } = mockRun();
    const s = source.getStatus();
    s.labs.notAvailable = [{ id: "vina", name: "AutoDock Vina", reason: "no Windows build" }];
    expect(text(byClass(view(s), "simlab__labs--missing")!)).toContain("AutoDock Vina - no Windows build");
  });

  it("has an empty state for each list", () => {
    const { source } = mockRun();
    const s = source.getStatus();
    s.labs = { available: [], notAvailable: [] };
    const tree = view(s);
    expect(text(byClass(tree, "simlab__labs--available")!)).toMatch(/No labs are available this run/);
    expect(text(byClass(tree, "simlab__labs--missing")!)).toMatch(/Every lab this run asks for is available/);
  });
});

describe("Simulator Lab measurements", () => {
  it("shows a measurement a lab did not produce as 'not measured: <reason>', never a number", () => {
    const { source, tick } = mockRun();
    tick(30);
    const t = text(byClass(view(source.getStatus()), "simlab__attempts")!);
    expect(t).toContain("unit cost not measured: cost lab not available: no supplier quotes configured");
    expect(t).toContain("peak stress not measured: mesh did not converge at the tapered rib");
    expect(t).not.toMatch(/unit cost \d/);
    expect(t).toMatch(/peak stress 117 MPa/);
  });

  it("treats a number that arrives without a provenance as not measured", () => {
    const { source, tick } = mockRun();
    tick(2);
    const s = source.getStatus();
    // A malformed record, as a future backend might send it.
    (s.attempts[0]!.measurements[1] as unknown as { provenance: unknown }).provenance = undefined;
    const t = text(byClass(view(s), "simlab__attempts")!);
    expect(t).toContain("mass not measured: no provenance recorded");
    expect(t).not.toMatch(/mass 231/);
  });

  it("has an empty state before any attempt", () => {
    const { source } = mockRun();
    expect(text(byClass(view(source.getStatus()), "simlab__attempts")!)).toMatch(/No attempts yet/);
  });
});

// A minimal hooks shim, as test/appHarness.ts drives App: run the component
// as a function, run its effects, and keep the cleanups they return.
const internals = (React as any).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
function mount(source: SimLabSource) {
  const state: unknown[] = [];
  const deps: unknown[][] = [];
  const cleanups: Array<() => void> = [];
  let index = 0;
  let pending: Array<() => unknown> = [];
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, j) => Object.is(x, b[j]));
  const dispatcher = {
    useState(init: unknown) {
      const k = index++;
      if (!(k in state)) state[k] = typeof init === "function" ? (init as () => unknown)() : init;
      return [state[k], (v: unknown) => (state[k] = typeof v === "function" ? (v as (p: unknown) => unknown)(state[k]) : v)];
    },
    useEffect(effect: () => unknown, ds?: unknown[]) {
      const k = index++;
      if (!(k in deps) || !ds || !same(deps[k], ds)) {
        deps[k] = ds as unknown[];
        pending.push(effect);
      }
    },
  };
  const run = () => {
    index = 0;
    const previous = internals.ReactCurrentDispatcher.current;
    internals.ReactCurrentDispatcher.current = dispatcher;
    try {
      return SimulatorLab({ source });
    } finally {
      internals.ReactCurrentDispatcher.current = previous;
    }
  };
  const settle = () => {
    run();
    const effects = pending;
    pending = [];
    for (const e of effects) {
      const c = e();
      if (typeof c === "function") cleanups.push(c as () => void);
    }
  };
  settle();
  const shown = () => (run().props as { status: SimLabStatus }).status;
  return { shown, element: run, unmount: () => cleanups.splice(0).forEach((c) => c()) };
}

describe("Simulator Lab container", () => {
  it("subscribes on mount, shows each status it is sent, and unsubscribes on unmount", () => {
    const { source, tick } = mockRun();
    let listeners = 0;
    let unsubscribed = 0;
    const counted: SimLabSource = {
      ...source,
      job: source.job,
      getStatus: () => source.getStatus(),
      subscribe(l: (e: SimLabEvent) => void) {
        listeners++;
        const off = source.subscribe(l);
        return () => {
          unsubscribed++;
          off();
        };
      },
    };
    const lab = mount(counted);
    expect(listeners).toBe(1);
    tick(1);
    expect(lab.shown().inFlight?.change).toBe(source.getStatus().inFlight!.change);
    lab.unmount();
    expect(unsubscribed).toBe(1);
  });
});

describe("Simulator Lab source rules", () => {
  const files = ["SimulatorLab.tsx", "simlabFormat.ts", "simulator-lab.css"].map((f) => readFileSync(join(DIR, f), "utf8"));
  const all = files.join("\n");

  it("names the missing labs with the literal words 'not available'", () => {
    expect(files[0]).toContain("not available");
  });

  it("adds no IPC: no window.forge, ipcRenderer or contextBridge", () => {
    expect(all).not.toMatch(/window\.forge|ipcRenderer|contextBridge/);
  });

  it("never says 'open source'", () => {
    expect(all).not.toMatch(/open[\s-]?source/i);
  });

  it("styles only with tokens that are defined", () => {
    const src = join(__dirname, "../src/design");
    const defined = new Set(
      ["tokens.css", "theme.css"].flatMap((f) => [...readFileSync(join(src, f), "utf8").matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])),
    );
    const used = [...files[2]!.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((n) => !defined.has(n))).toEqual([]);
  });
});

describe("Simulator Lab review fixes", () => {
  it("puts both lab lists inside the header", () => {
    const { source } = mockRun();
    const head = byClass(view(source.getStatus()), "simlab__header")!;
    expect(byClass(head, "simlab__labs--available")).toBeDefined();
    expect(byClass(head, "simlab__labs--missing")).toBeDefined();
    expect(text(head)).toContain("Labs not available this run Unit cost - no supplier quotes configured");
  });

  // Read a shown duration back: "1 h 3 min", "1 min 30 s", "2 s".
  const shownMs = (s: string) =>
    [...s.matchAll(/(\d+(?:\.\d+)?) (h|min|s)\b/g)].reduce(
      (sum, [, n, u]) => sum + Number(n) * (u === "h" ? 3600000 : u === "min" ? 60000 : 1000),
      0,
    );
  const capShown = (wallClockMs: number) => {
    const { source } = mockRun();
    const s = source.getStatus();
    s.budget.limits.wallClockMs = wallClockMs;
    return header(s).match(/Wall-clock .*? of (.+?) Model calls/)![1]!;
  };

  it("never shows a wall-clock cap lower than it really is", () => {
    expect(capShown(1500)).not.toBe("1 s");
    for (const cap of [1500, 2001, 59500, 90500, 119999, 3725000, 3599001, 14399000, 4 * 3600000 - 1]) {
      expect(shownMs(capShown(cap))).toBeGreaterThanOrEqual(cap);
    }
  });

  it("keeps whole caps exact and shows hours with minutes", () => {
    expect(capShown(600000)).toBe("10 min");
    expect(capShown(90000)).toBe("1 min 30 s");
    expect(capShown(3725000)).toBe("1 h 3 min");
    expect(capShown(7200000)).toBe("2 h 0 min");
    expect(capShown(3599001)).toBe("1 h 0 min");
  });

  it("shows elapsed time over an hour in hours and minutes", () => {
    const { source } = mockRun();
    const s = source.getStatus();
    s.elapsedMs = 2 * 3600000 + 5000;
    expect(header(s)).toMatch(/Elapsed 2 h 0 min/);
  });
});

describe("Simulator Lab attempts", () => {
  const items = (status: SimLabStatus) => findAll(byClass(view(status), "simlab__attempts")!, (n) => hasClass(n, "simlab__attempt"));
  const measurementRows = (item: El) => findAll(item, (n) => hasClass(n, "simlab__measurement"));
  const finished = () => {
    const { source, tick } = mockRun();
    tick(30);
    return source.getStatus();
  };

  it("says 'No attempts yet' before the first attempt, even with one in flight", () => {
    const { source, tick } = mockRun();
    tick(1);
    const s = source.getStatus();
    expect(s.inFlight).not.toBeNull();
    expect(items(s)).toEqual([]);
    expect(text(byClass(view(s), "simlab__attempts")!)).toMatch(/No attempts yet/);
  });

  it("lists attempts newest first, as the source has them", () => {
    const s = finished();
    const shown = items(s).map((li) => text(byClass(li, "simlab__change")!));
    const expected = [...s.attempts].reverse().map((a, i) => `${s.attempts.length - i}. ${a.change}`);
    expect(shown).toEqual(expected);
  });

  it("follows the source through subscribe, newest first as each attempt lands", () => {
    const { source, tick } = mockRun();
    const lab = mount(source);
    tick(2);
    expect(items(lab.shown()).length).toBe(1);
    tick(2);
    const s = lab.shown();
    expect(s).toEqual(source.getStatus());
    expect(text(byClass(items(s)[0]!, "simlab__change")!)).toContain(source.getStatus().attempts[1]!.change);
    lab.unmount();
  });

  it("shows each attempt's why, tools, and decision with its reason", () => {
    const s = finished();
    const newest = [...s.attempts].reverse();
    items(s).forEach((li, i) => {
      const a = newest[i]!;
      expect(text(byClass(li, "simlab__why")!)).toBe(`Why: ${a.why}`);
      expect(text(byClass(li, "simlab__tools")!)).toBe(`Tools: ${a.tools.join(", ")}`);
      const decision = text(byClass(li, "simlab__decision")!);
      expect(decision).toBe(a.decision === "kept" ? "Kept" : "Rejected");
      expect(text(byClass(li, "simlab__reason")!)).toBe(`${a.decision === "kept" ? "Kept" : "Rejected"} because: ${a.reason}`);
    });
  });

  it("makes kept and rejected attempts visibly distinct", () => {
    const s = finished();
    const newest = [...s.attempts].reverse();
    const li = items(s);
    expect(newest.some((a) => a.decision === "kept")).toBe(true);
    expect(newest.some((a) => a.decision === "rejected")).toBe(true);
    newest.forEach((a, i) => {
      expect(hasClass(li[i]!, `simlab__attempt--${a.decision}`)).toBe(true);
      expect(hasClass(li[i]!, `simlab__attempt--${a.decision === "kept" ? "rejected" : "kept"}`)).toBe(false);
      expect(hasClass(byClass(li[i]!, "simlab__decision")!, `simlab__decision--${a.decision}`)).toBe(true);
    });
    const css = readFileSync(join(DIR, "simulator-lab.css"), "utf8");
    expect(css).toMatch(/\.simlab__attempt--kept\s*\{[^}]*border-left-color/);
    expect(css).toMatch(/\.simlab__attempt--rejected\s*\{[^}]*border-left-color/);
  });

  it("shows every measurement with name, value, unit and the lab and run that produced it", () => {
    const s = finished();
    const newest = [...s.attempts].reverse();
    items(s).forEach((li, i) => {
      const rows = measurementRows(li);
      const ms = newest[i]!.measurements;
      expect(rows.length).toBe(ms.length);
      ms.forEach((m, j) => {
        const row = rows[j]!;
        if (m.value === null) return;
        expect(hasClass(row, "simlab__measurement--result")).toBe(true);
        expect(text(byClass(row, "simlab__value")!)).toBe(`${m.value} ${m.unit}`);
        expect(text(row)).toContain(`${m.name} ${m.value} ${m.unit}`);
        expect(text(byClass(row, "simlab__provenance")!)).toBe(`from ${m.provenance.lab}, run ${m.provenance.runId}`);
      });
    });
  });

  it("renders a measurement with no provenance as 'not measured: ...', never styled as a result", () => {
    const s = finished();
    const newest = [...s.attempts].reverse();
    let seen = 0;
    items(s).forEach((li, i) => {
      const rows = measurementRows(li);
      newest[i]!.measurements.forEach((m, j) => {
        if (m.value !== null) return;
        seen++;
        const row = rows[j]!;
        expect(text(row)).toBe(`${m.name} ${m.provenance}`);
        expect(text(row)).toMatch(/ not measured: \S/);
        expect(hasClass(row, "simlab__measurement--not-measured")).toBe(true);
        expect(hasClass(row, "simlab__measurement--result")).toBe(false);
        expect(byClass(row, "simlab__value")).toBeUndefined();
        expect(byClass(row, "simlab__provenance")).toBeUndefined();
      });
    });
    expect(seen).toBeGreaterThanOrEqual(7);
  });

  it("counts and totals nothing that was not measured: every number shown comes from the source", () => {
    const s = finished();
    // Turn every stress and mass reading into "not measured" too.
    for (const a of s.attempts) {
      a.measurements = a.measurements.map((m) => ({ name: m.name, value: null, unit: m.unit, provenance: "not measured: lab offline" }));
    }
    const tree = view(s);
    const list = byClass(tree, "simlab__attempts")!;
    expect(findAll(list, (n) => hasClass(n, "simlab__value") || hasClass(n, "simlab__measurement--result"))).toEqual([]);
    // Take out every string the source gave; what is left may hold only the attempt numbers.
    let rest = text(list);
    const given = s.attempts.flatMap((a) => [a.change, a.why, a.reason, ...a.tools, ...a.measurements.map((m) => String(m.provenance))]);
    for (const g of given.sort((x, y) => y.length - x.length)) rest = rest.split(g).join(" ");
    const numbers = (rest.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).sort((x, y) => x - y);
    expect(numbers).toEqual(s.attempts.map((_, i) => i + 1));
    // The header counts attempts, never measurements.
    expect(text(byClass(tree, "simlab__header")!)).not.toMatch(/measure/i);
  });

  it("never shows a screening prediction as a measured result", () => {
    const s = finished();
    expect(s.screeningRejections.length).toBeGreaterThan(0);
    const list = byClass(view(s), "simlab__attempts")!;
    for (const r of s.screeningRejections) {
      expect(text(list)).not.toContain(r.change);
      expect(text(list)).not.toContain(String(r.predictedMargin.value));
    }
  });
});

describe("Simulator Lab best-so-far", () => {
  const run = (budget?: Partial<SimLabBudget>) => mockRun(budget);
  const best = (status: SimLabStatus, targets: SimLabTarget[]) =>
    byClass(render(<SimulatorLabView status={status} targets={targets} />), "simlab__best")!;
  const rows = (section: El) => findAll(section, (n) => hasClass(n, "simlab__target"));
  const cmp = (t: SimLabTarget) => `${t.comparator === "<=" ? "≤" : "≥"} ${t.value} ${t.unit}`;
  // Worked out here from the measurement and the target, not read from the panel.
  const expectedDistance = (v: number, t: SimLabTarget) => {
    const short = t.comparator === "<=" ? v - t.value : t.value - v;
    return short <= 0 ? "met" : `short by ${short} ${t.unit}`;
  };

  // The row as a reader sees it: the text in order, with no spacing added between elements.
  const content = (n: El): string =>
    n.children.map((c) => (typeof c === "string" ? c : content(c))).join("").replace(/\s+/g, " ").trim();
  const op = (t: SimLabTarget) => (t.comparator === "<=" ? "≤" : "≥");

  it("reads a measured target as '<label>: <value> <unit>, target <op><limit>', then its distance, lab and run", () => {
    const { source, tick } = run();
    tick(2); // attempt 1: 168 MPa against <= 120, 231 g against <= 250
    const s = source.getStatus();
    const bestAttempt = s.attempts[s.bestSoFar!.attemptIndex]!;
    const shown = rows(best(s, source.job.targets));
    let checked = 0;
    source.job.targets.forEach((t, i) => {
      const m = bestAttempt.measurements.find((x) => x.name === t.name)!;
      if (m.value === null) return;
      const row = shown[i]!;
      const compact = `${t.name}: ${m.value} ${m.unit}, target ${op(t)}${t.value}`;
      expect(content(row)).toBe(`${compact}; ${expectedDistance(m.value, t)}; from ${m.provenance.lab}, run ${m.provenance.runId}`);
      // The limit's unit is still there for anyone who asks for it.
      expect(byClass(row, "simlab__target-value")!.attrs.title).toBe(`target ${cmp(t)}`);
      checked += 1;
    });
    expect(checked).toBe(2);
    expect(content(shown[0]!)).toBe("peak stress: 168 MPa, target ≤120; short by 48 MPa; from fea-static, run mock-run-1-fea");
    expect(content(shown[1]!)).toBe("mass: 231 g, target ≤250; met; from mass-props, run mock-run-1-mass");
  });

  it("reads a target with no measurement as '<label>: not measured: <reason>, target <op><limit>', with no distance and never zero", () => {
    const { source, tick } = run();
    tick(30);
    const s = source.getStatus();
    const t = source.job.targets.find((x) => x.name === "unit cost")!;
    const row = rows(best(s, source.job.targets)).find((r) => text(byClass(r, "simlab__target-name")!) === "unit cost")!;
    expect(content(row)).toBe(`unit cost: not measured: cost lab not available: no supplier quotes configured, target ${op(t)}${t.value}`);
    expect(byClass(row, "simlab__target-value")!.attrs.title).toBe(`target ${cmp(t)}`);
    expect(byClass(row, "simlab__distance")).toBeUndefined();
    expect(byClass(row, "simlab__value")).toBeUndefined();
    expect(content(row)).not.toMatch(/short by|\bmet\b|: 0\b|\b0 USD/);
  });

  it("has an empty state before any attempt", () => {
    const { source } = run();
    const section = best(source.getStatus(), source.job.targets);
    expect(text(section)).toMatch(/No attempts yet/);
    expect(rows(section)).toEqual([]);
    expect(text(section)).not.toMatch(/no way was found/i);
  });

  it("shows the source's best attempt with each target's best value, unit, provenance, target and distance", () => {
    for (const ticks of [2, 6, 10, 30]) {
      const { source, tick } = run();
      tick(ticks);
      const s = source.getStatus();
      const section = best(s, source.job.targets);
      const bestAttempt = s.attempts[s.bestSoFar!.attemptIndex]!;
      expect(text(byClass(section, "simlab__best-attempt")!)).toBe(`Attempt ${s.bestSoFar!.attemptIndex + 1}: ${bestAttempt.change}`);
      const shown = rows(section);
      expect(shown.length).toBe(source.job.targets.length);
      source.job.targets.forEach((t, i) => {
        const row = shown[i]!;
        expect(text(byClass(row, "simlab__target-name")!)).toBe(t.name);
        expect(text(byClass(row, "simlab__target-value")!)).toBe(`target ${op(t)}${t.value}`);
        expect(byClass(row, "simlab__target-value")!.attrs.title).toBe(`target ${cmp(t)}`);
        const m = bestAttempt.measurements.find((x) => x.name === t.name)!;
        if (m.value === null) return;
        expect(text(byClass(row, "simlab__value")!)).toBe(`${m.value} ${m.unit}`);
        expect(text(byClass(row, "simlab__provenance")!)).toBe(`from ${m.provenance.lab}, run ${m.provenance.runId}`);
        expect(text(byClass(row, "simlab__distance")!)).toBe(expectedDistance(m.value, t));
        expect(hasClass(row, expectedDistance(m.value, t) === "met" ? "simlab__target--met" : "simlab__target--short")).toBe(true);
      });
    }
  });

  it("says when a target is met and how far short one still is", () => {
    const { source, tick } = run();
    tick(2); // attempt 1: 168 MPa against <= 120, 231 g against <= 250
    const section = best(source.getStatus(), source.job.targets);
    const [stress, mass] = rows(section);
    expect(text(byClass(stress!, "simlab__distance")!)).toBe("short by 48 MPa");
    expect(text(byClass(mass!, "simlab__distance")!)).toBe("met");
  });

  it("shows a target with no provenanced measurement as 'not measured: <reason>', never a distance or zero", () => {
    const { source, tick } = run();
    tick(30);
    const s = source.getStatus();
    const row = rows(best(s, source.job.targets)).find((r) => text(byClass(r, "simlab__target-name")!) === "unit cost")!;
    expect(text(row)).toContain("not measured: cost lab not available: no supplier quotes configured");
    expect(hasClass(row, "simlab__target--not-measured")).toBe(true);
    expect(byClass(row, "simlab__distance")).toBeUndefined();
    expect(byClass(row, "simlab__value")).toBeUndefined();
    expect(text(row)).not.toMatch(/short by|\bmet\b|\b0 USD/);
  });

  it("takes a distance only from a measurement with provenance, whatever distance the source sends", () => {
    const { source, tick } = run();
    tick(2);
    const s = source.getStatus();
    // The source still claims a distance; the measurement behind it has lost its provenance.
    expect(s.bestSoFar!.distances[0]!.distance).toBe(48);
    (s.attempts[s.bestSoFar!.attemptIndex]!.measurements[0] as unknown as { provenance: unknown }).provenance = undefined;
    const row = rows(best(s, source.job.targets))[0]!;
    expect(text(row)).toContain("not measured: no provenance recorded");
    expect(byClass(row, "simlab__distance")).toBeUndefined();
    expect(text(row)).not.toMatch(/48|168|short by|\bmet\b/);
  });

  it("says plainly that no way was found when the run ends with no attempt meeting every target", () => {
    const { source, tick } = run();
    tick(5);
    expect(text(best(source.getStatus(), source.job.targets))).not.toMatch(/no way was found/i);
    tick(30);
    const s = source.getStatus();
    expect(s.state).toBe("stopped");
    expect(text(best(s, source.job.targets))).toMatch(/No way was found to meet every target/);
  });

  it("says no way was found, with the empty state, when the run ends before any attempt", () => {
    const { source, tick } = run({ modelCalls: 1 });
    tick(3);
    const s = source.getStatus();
    expect(s.state).toBe("stopped");
    expect(s.attempts).toEqual([]);
    const t = text(best(s, source.job.targets));
    expect(t).toMatch(/No attempts yet/);
    expect(t).toMatch(/No way was found to meet every target/);
  });

  it("does not say no way was found when an attempt meets every target with measured results", () => {
    const { source, tick } = run();
    tick(30);
    const s = source.getStatus();
    const b = s.attempts[s.bestSoFar!.attemptIndex]!;
    b.measurements[2] = { name: "unit cost", value: 3.5, unit: "USD", provenance: { lab: "cost-model", runId: "quote-7", at: "2026-12-18T10:00:00Z" } };
    // For the cost lab to have measured it, it has to be available this run.
    s.labs = {
      available: [...s.labs.available, { id: "cost-model", name: "Unit cost" }],
      notAvailable: s.labs.notAvailable.filter((l) => l.id !== "cost-model"),
    };
    const t = text(best(s, source.job.targets));
    expect(t).not.toMatch(/no way was found/i);
    expect(t).toMatch(new RegExp(`Attempt ${s.bestSoFar!.attemptIndex + 1} meets every target`));
  });

  it("has a plain state when attempts exist but none has been kept", () => {
    const { source, tick } = run();
    tick(2);
    const s = source.getStatus();
    s.attempts[0]!.decision = "rejected";
    s.bestSoFar = null;
    const section = best(s, source.job.targets);
    expect(text(section)).toMatch(/No attempt has been kept yet/);
    expect(rows(section)).toEqual([]);
  });

  it("reads targets and status from the source through the container", () => {
    const { source, tick } = run();
    tick(2);
    const section = byClass(render(<SimulatorLab source={source} />), "simlab__best")!;
    expect(text(byClass(rows(section)[0]!, "simlab__target-value")!)).toBe(`target ${op(source.job.targets[0]!)}${source.job.targets[0]!.value}`);
    expect(byClass(rows(section)[0]!, "simlab__target-value")!.attrs.title).toBe(`target ${cmp(source.job.targets[0]!)}`);
    expect(text(byClass(rows(section)[0]!, "simlab__distance")!)).toBe("short by 48 MPa");
  });

  it("never shows a screening prediction, and leaves 'predicted, never made' where it was", () => {
    const { source, tick } = run();
    tick(30);
    const s = source.getStatus();
    const t = text(best(s, source.job.targets));
    for (const r of s.screeningRejections) expect(t).not.toContain(String(r.predictedMargin.value));
    const tree = readFileSync(join(__dirname, "../src/features/projects/CandidateTree.tsx"), "utf8");
    expect(tree).toContain("newly designed — predicted, never made");
    expect(tree).toContain("combined — predicted, never made");
  });
});

describe("Simulator Lab archive grid", () => {
  const grid = (status: SimLabStatus) => byClass(render(<SimulatorLabView status={status} />), "simlab__archive")!;
  const table = (section: El) => find(section, (n) => n.tag === "table")!;
  const cellsOf = (section: El) => findAll(section, (n) => n.tag === "td" && "data-state" in n.attrs);
  const cellAt = (section: El, blocker: string, column: string) =>
    cellsOf(section).find((c) => c.attrs["data-blocker"] === blocker && c.attrs["data-column"] === column)!;
  const filled = (section: El) => text(byClass(section, "simlab__archive-filled")!);
  // What a cell should be, worked out here from the source: measured only with a provenanced value.
  const expectedCell = (s: SimLabStatus, blocker: string, column: string) => {
    const c = s.archive.cells.find((x) => x.blocker === blocker && x.column === column);
    if (!c || c.state === "empty") return { state: "empty" as const };
    const m = s.attempts[c.attemptIndex]!.measurements.find((x) => x.name === blocker);
    if (m && m.value !== null && typeof m.provenance === "object" && m.provenance) {
      return { state: "measured" as const, value: `${m.value} ${m.unit}`, source: `from ${m.provenance.lab}, run ${m.provenance.runId}` };
    }
    const reason = m && typeof m.provenance === "string" ? m.provenance : c.state === "not-measured" ? c.reason : "not measured: no provenance recorded";
    return { state: "not-measured" as const, reason };
  };
  const measuredCount = (s: SimLabStatus) =>
    s.archive.blockers.flatMap((b) => s.archive.columns.map((c) => expectedCell(s, b, c))).filter((e) => e.state === "measured").length;

  // Every status the mock run passes through, one tick at a time, until it ends.
  const wholeRun = () => {
    const { source, tick } = mockRun();
    const steps: SimLabStatus[] = [source.getStatus()];
    for (let i = 0; i < 200 && source.getStatus().state !== "stopped"; i++) {
      tick();
      steps.push(source.getStatus());
    }
    expect(source.getStatus().state).toBe("stopped");
    return steps;
  };
  const filledOf = (section: El) => {
    const m = /^Archive cells filled: (\d+) of (\d+)$/.exec(filled(section));
    expect(m).not.toBeNull();
    return { n: Number(m![1]), of: Number(m![2]) };
  };

  it("never lets the filled count drop over the whole run, and ends with more filled than it started", () => {
    const counts = wholeRun().map((s) => {
      const section = grid(s);
      const c = filledOf(section);
      expect(c.of).toBe(cellsOf(section).length);
      return c;
    });
    expect(counts.length).toBeGreaterThan(10);
    counts.forEach((c, i) => {
      if (i === 0) return;
      // Checked at every step, with the step named if it fails.
      expect([i, c.n >= counts[i - 1]!.n, c.of]).toEqual([i, true, counts[0]!.of]);
    });
    expect(counts[0]!.n).toBe(0);
    expect(counts[counts.length - 1]!.n).toBeGreaterThan(counts[0]!.n);
  });

  it("never shows a zero or a blank in a not-measured cell, and never counts one as filled, at any step of the run", () => {
    const zero = /(^|[^\d.])0+(\.0+)?(?![\d.])/;
    let seen = 0;
    wholeRun().forEach((s, i) => {
      const section = grid(s);
      const cells = cellsOf(section);
      const notMeasured = cells.filter((c) => c.attrs["data-state"] === "not-measured");
      for (const c of notMeasured) {
        const where = `step ${i}, ${c.attrs["data-blocker"]} x ${c.attrs["data-column"]}`;
        expect([where, text(c)]).toEqual([where, expect.stringMatching(/^not measured: \S/)]);
        expect([where, zero.test(text(c)), zero.test(c.attrs["aria-label"] ?? "")]).toEqual([where, false, false]);
        expect([where, byClass(c, "simlab__value")]).toEqual([where, undefined]);
        expect([where, hasClass(c, "simlab__cell--measured")]).toEqual([where, false]);
      }
      seen += notMeasured.length;
      const measured = cells.filter((c) => c.attrs["data-state"] === "measured").length;
      expect([i, filledOf(section).n]).toEqual([i, measured]);
      expect([i, filledOf(section).n <= cells.length - notMeasured.length]).toEqual([i, true]);
    });
    expect(seen).toBeGreaterThan(0);
  });

  it("is a table with a caption, a header per column and per blocker, and one cell for each pair", () => {
    const { source } = mockRun();
    const s = source.getStatus();
    const section = grid(s);
    const t = table(section);
    expect(text(find(t, (n) => n.tag === "caption")!)).toBe(
      `Archive: ${s.archive.blockers.length} blockers by ${s.archive.columns.length} mechanisms`,
    );
    expect(findAll(t, (n) => n.tag === "th" && n.attrs.scope === "col").map(text)).toEqual(["Blocker", ...s.archive.columns]);
    expect(findAll(t, (n) => n.tag === "th" && n.attrs.scope === "row").map(text)).toEqual(s.archive.blockers);
    expect(cellsOf(section).length).toBe(s.archive.blockers.length * s.archive.columns.length);
  });

  it("matches getStatus() cell by cell as attempts arrive", () => {
    const { source, tick } = mockRun();
    for (let step = 0; step < 16; step++) {
      const s = source.getStatus();
      const section = grid(s);
      for (const b of s.archive.blockers) {
        for (const c of s.archive.columns) {
          const td = cellAt(section, b, c);
          const want = expectedCell(s, b, c);
          expect(td.attrs["data-state"]).toBe(want.state);
          if (want.state === "measured") {
            expect(text(byClass(td, "simlab__value")!)).toBe(want.value);
            expect(text(byClass(td, "simlab__provenance")!)).toBe(want.source);
          } else if (want.state === "not-measured") {
            expect(text(td)).toBe(want.reason);
          } else {
            expect(text(td)).toBe("empty");
          }
        }
      }
      expect(filled(section)).toBe(`Archive cells filled: ${measuredCount(s)} of ${s.archive.cells.length}`);
      tick(1);
    }
  });

  it("fills in through the container's subscription", () => {
    const { source, tick } = mockRun();
    const lab = mount(source);
    expect(filled(grid(lab.shown()))).toBe("Archive cells filled: 0 of 12");
    tick(2);
    const section = grid(lab.shown());
    expect(filled(section)).toBe("Archive cells filled: 1 of 12");
    expect(cellAt(section, "peak stress", "rib").attrs["data-state"]).toBe("measured");
    lab.unmount();
  });

  it("keeps not measured apart from empty and from measured, and out of the filled count", () => {
    const { source, tick } = mockRun();
    tick(30);
    const s = source.getStatus();
    const section = grid(s);
    const notMeasured = cellAt(section, "unit cost", "wall thickness");
    const empty = cellAt(section, "unit cost", "material");
    const measured = cellAt(section, "peak stress", "rib");
    expect([notMeasured, empty, measured].map((c) => c.attrs["data-state"])).toEqual(["not-measured", "empty", "measured"]);
    for (const [a, b] of [[notMeasured, empty], [notMeasured, measured]] as const) {
      expect(a.attrs["data-state"]).not.toBe(b.attrs["data-state"]);
      expect(a.attrs.class).not.toBe(b.attrs.class);
      expect(text(a)).not.toBe(text(b));
      expect(a.attrs["aria-label"]!.split(": ").slice(1).join(": ")).not.toBe(b.attrs["aria-label"]!.split(": ").slice(1).join(": "));
    }
    expect(text(notMeasured)).toMatch(/^not measured: \S/);
    expect(byClass(notMeasured, "simlab__value")).toBeUndefined();
    expect(notMeasured.attrs["aria-label"]).toBe(`unit cost, wall thickness: ${text(notMeasured)}`);
    expect(empty.attrs["aria-label"]).toBe("unit cost, material: empty, nothing tried yet");
    expect(measured.attrs["aria-label"]).toMatch(/^peak stress, rib: measured, \d+ MPa from fea-static, run mock-run-\d+-fea$/);

    const states = cellsOf(section).map((c) => c.attrs["data-state"]);
    const nm = states.filter((x) => x === "not-measured").length;
    expect(nm).toBeGreaterThan(0);
    const m = states.filter((x) => x === "measured").length;
    expect(filled(section)).toBe(`Archive cells filled: ${m} of ${states.length}`);
    expect(m + nm).toBeGreaterThan(m);
  });

  it("does not trust a source cell marked measured whose value has no provenance", () => {
    const { source, tick } = mockRun();
    tick(2);
    const s = source.getStatus();
    expect(s.archive.cells.find((c) => c.blocker === "peak stress" && c.column === "rib")!.state).toBe("measured");
    (s.attempts[0]!.measurements[0] as unknown as { provenance: unknown }).provenance = undefined;
    const section = grid(s);
    const td = cellAt(section, "peak stress", "rib");
    expect(td.attrs["data-state"]).toBe("not-measured");
    expect(text(td)).toBe("not measured: no provenance recorded");
    expect(text(td)).not.toMatch(/168/);
    expect(filled(section)).toBe("Archive cells filled: 0 of 12");
  });

  it("styles the three states differently, not by colour alone", () => {
    const css = readFileSync(join(DIR, "simulator-lab.css"), "utf8");
    const rule = (state: string) => css.match(new RegExp(`\\[data-state="${state}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    const style = (state: string) => rule(state).match(/border-style:\s*(\w+)/)?.[1];
    expect([style("measured"), style("not-measured"), style("empty")]).toEqual(["solid", "dashed", "dotted"]);
    expect(rule("not-measured")).toMatch(/font-style:\s*italic/);
  });

  it("has a legend that explains the three states", () => {
    const { source } = mockRun();
    const legend = byClass(grid(source.getStatus()), "simlab__legend")!;
    const items = findAll(legend, (n) => "data-state" in n.attrs);
    expect(items.map((i) => i.attrs["data-state"])).toEqual(["measured", "not-measured", "empty"]);
    const t = text(legend);
    expect(t).toMatch(/measured: a value a lab produced, with the lab and run it came from/);
    expect(t).toMatch(/not measured: <reason>: tried or predicted, but no lab produced a value; not counted as filled/);
    expect(t).toMatch(/empty: nothing tried yet/);
  });

  it("has an empty state when the archive has no cells", () => {
    const { source } = mockRun();
    const s = source.getStatus();
    s.archive = { columnAxis: "cost-band", blockers: [], columns: [], cells: [] };
    const section = grid(s);
    expect(text(section)).toMatch(/The archive has no cells yet/);
    expect(find(section, (n) => n.tag === "table")).toBeUndefined();
  });

  it("names the column axis, cost band as well as mechanism", () => {
    const { source } = mockRun();
    const s = source.getStatus();
    s.archive.columnAxis = "cost-band";
    expect(text(find(table(grid(s)), (n) => n.tag === "caption")!)).toBe("Archive: 3 blockers by 4 cost bands");
  });

  it("labels screened-out candidates 'predicted, never made', outside the grid", () => {
    const { source, tick } = mockRun();
    tick(30);
    const s = source.getStatus();
    const section = grid(s);
    const screened = findAll(byClass(section, "simlab__screened")!, (n) => n.tag === "li");
    expect(screened.length).toBe(s.screeningRejections.length);
    [...s.screeningRejections].reverse().forEach((r, i) => {
      const t = text(screened[i]!);
      expect(t).toContain(`${r.change} — predicted, never made`);
      expect(t).toContain(`Screened out: ${r.reason}`);
      expect(t).toContain(`predicted margin ${r.predictedMargin.value} ${r.predictedMargin.unit} on ${r.predictedMargin.target} (a prediction, not a measurement)`);
      expect(text(table(section))).not.toContain(r.change);
    });
  });
  it("keeps a cell the source marks not measured as not measured, even when its attempt has a value", () => {
    const { source, tick } = mockRun();
    tick(30);
    const s = source.getStatus();
    const i = s.archive.cells.findIndex((c) => c.blocker === "peak stress" && c.column === "rib");
    const before = s.archive.cells[i]!;
    expect(before.state).toBe("measured");
    if (before.state === "empty") return;
    // The attempt behind it still has a provenanced 117 MPa; the source holds it back.
    s.archive.cells[i] = { blocker: "peak stress", column: "rib", state: "not-measured", attemptIndex: before.attemptIndex, reason: "not measured: lab result rejected by review" };
    const section = grid(s);
    const td = cellAt(section, "peak stress", "rib");
    expect(td.attrs["data-state"]).toBe("not-measured");
    expect(text(td)).toBe("not measured: lab result rejected by review");
    expect(td.attrs["aria-label"]).toBe("peak stress, rib: not measured: lab result rejected by review");
    expect(byClass(td, "simlab__value")).toBeUndefined();
    expect(text(td)).not.toMatch(/117/);
    const measured = cellsOf(section).filter((c) => c.attrs["data-state"] === "measured").length;
    expect(filled(section)).toBe(`Archive cells filled: ${measured} of 12`);
    expect(measured).toBe(s.progress.archive.measured - 1);
  });
});

describe("Simulator Lab spinning", () => {
  // A run that improves once and then keeps trying worse changes.
  const step = (n: number, stress: number, mass: number, decision: "kept" | "rejected"): MockScriptStep => ({
    kind: "attempt",
    blocker: "peak stress",
    mechanism: "rib",
    change: `Change ${n}`,
    why: `Reason ${n}`,
    reading: { stress, mass },
    decision,
    reason: decision === "kept" ? "Better" : "Worse",
  });
  const SPIN: MockScriptStep[] = [step(1, 168, 231, "kept"), ...[2, 3, 4, 5, 6].map((n) => step(n, 170 + n, 232, "rejected"))];

  function liveRun(script?: MockScriptStep[]) {
    let clock = Date.parse("2026-12-18T10:00:00Z");
    let fn: (() => void) | null = null;
    const scheduler: MockScheduler = { set: (f) => ((fn = f), 1), clear: () => (fn = null) };
    const source = createMockSimLabSource({ now: () => clock, scheduler, tickMs: 1000, script });
    const lab = mount(source);
    const tick = (n = 1) => {
      for (let i = 0; i < n; i++) {
        clock += 1000;
        fn?.();
      }
    };
    const panel = () => render(lab.element());
    return { source, lab, tick, panel };
  }
  const metrics = (tree: El) => byClass(tree, "simlab__metrics")!;
  const warning = (tree: El) => byClass(tree, "simlab__spinning");
  const metric = (tree: El, name: string) =>
    text(findAll(metrics(tree), (n) => n.tag === "div" && hasClass(n, "simlab__metric")).find((d) => text(d).startsWith(name))!);

  // Worked out here from getStatus(): best distance per target over kept attempts with provenance.
  const series = (s: SimLabStatus, targets: SimLabTarget[]) =>
    targets.map((t) => {
      const points: Array<{ round: number; distance: number }> = [];
      let best: number | null = null;
      s.attempts.forEach((a, i) => {
        if (a.decision !== "kept") return;
        const m = a.measurements.find((x) => x.name === t.name);
        if (!m || m.value === null || typeof m.provenance !== "object" || !m.provenance || m.unit !== t.unit) return;
        const d = Math.max(0, t.comparator === "<=" ? m.value - t.value : t.value - m.value);
        if (best === null || d < best) {
          best = d;
          points.push({ round: i + 1, distance: d });
        }
      });
      return { name: t.name, points };
    });
  const roundsSince = (s: SimLabStatus, targets: SimLabTarget[]) => {
    const last = Math.max(0, ...series(s, targets).flatMap((x) => x.points.map((p) => p.round)));
    return s.attempts.length - last;
  };

  it("has an empty state before any attempt, and no warning", () => {
    const { panel } = liveRun();
    const tree = panel();
    expect(text(metrics(tree))).toMatch(/No attempts yet, so there is no progress to show/);
    expect(findAll(metrics(tree), (n) => hasClass(n, "simlab__series-target"))).toEqual([]);
    expect(warning(tree)).toBeUndefined();
  });

  it("shows attempts, evaluations saved by screening, cells filled and rounds since improvement, as getStatus() has them", () => {
    const { source, tick, panel } = liveRun();
    tick(2);
    for (let i = 0; i < 14; i++) {
      const s = source.getStatus();
      const tree = panel();
      expect(metric(tree, "Attempts")).toBe(`Attempts ${s.attempts.length}`);
      expect(metric(tree, "Expensive evaluations saved by screening")).toBe(
        `Expensive evaluations saved by screening ${s.screeningRejections.length}`,
      );
      expect(metric(tree, "Archive cells filled")).toBe(text(byClass(tree, "simlab__archive-filled")!).replace("filled:", "filled"));
      expect(metric(tree, "Rounds since last improvement")).toBe(`Rounds since last improvement ${roundsSince(s, source.job.targets)}`);
      tick(1);
    }
  });

  it("counts archive cells filled as the grid does, measured cells only", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const s = source.getStatus();
    const tree = panel();
    expect(metric(tree, "Archive cells filled")).toBe(`Archive cells filled ${s.progress.archive.measured} of ${s.archive.cells.length}`);
    expect(s.progress.archive.notMeasured).toBeGreaterThan(0);
  });

  it("draws each target's best-so-far distance over time from provenanced measurements only", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const s = source.getStatus();
    const tree = panel();
    const rows = findAll(metrics(tree), (n) => hasClass(n, "simlab__series-target"));
    const expected = series(s, source.job.targets);
    expect(rows.map((r) => r.attrs["data-target"])).toEqual(expected.map((e) => e.name));
    expected.forEach((e, i) => {
      const points = findAll(rows[i]!, (n) => hasClass(n, "simlab__point"));
      expect(points.map((p) => [Number(p.attrs["data-round"]), Number(p.attrs["data-distance"])])).toEqual(
        e.points.map((p) => [p.round, p.distance]),
      );
    });
    // In this script: peak stress short by 48, then 1, then met; mass met from round 1.
    expect(expected[0]!.points).toEqual([{ round: 1, distance: 48 }, { round: 3, distance: 1 }, { round: 5, distance: 0 }]);
    expect(text(rows[0]!)).toContain("round 1: short by 48 MPa");
    expect(text(rows[0]!)).toContain("round 5: met");
  });

  it("names the lab and run behind every point of the series, as the measurement itself does", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const s = source.getStatus();
    const rows = findAll(metrics(panel()), (n) => hasClass(n, "simlab__series-target") && !hasClass(n, "simlab__series-target--not-measured"));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const points = findAll(row, (n) => hasClass(n, "simlab__point"));
      expect(points.length).toBeGreaterThan(0);
      for (const p of points) {
        const m = s.attempts[Number(p.attrs["data-round"]) - 1]!.measurements.find((x) => x.name === row.attrs["data-target"])!;
        if (m.value === null) throw new Error("a series point came from an unmeasured value");
        expect(text(p)).toMatch(new RegExp(`^round \\d+: (met|short by .+) \\(from ${m.provenance.lab}, run ${m.provenance.runId}\\)$`));
      }
    }
    expect(text(rows[0]!)).toContain("round 1: short by 48 MPa (from fea-static, run mock-run-1-fea)");
  });

  it("never shows a measured value in the panel without its lab and run beside it", () => {
    const { tick, panel } = liveRun();
    tick(30);
    const tree = panel();
    const holders = findAll(tree, (n) => kids(n).some((k) => hasClass(k, "simlab__value")));
    expect(holders.length).toBeGreaterThan(0);
    for (const h of holders) {
      const provenance = kids(h).find((k) => hasClass(k, "simlab__provenance"));
      expect(provenance && text(provenance)).toMatch(/^from \S+, run \S+$/);
    }
  });

  it("shows a target with no provenanced measurement as 'not measured: <reason>', never zero", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const row = findAll(metrics(panel()), (n) => hasClass(n, "simlab__series-target")).find((r) => r.attrs["data-target"] === "unit cost")!;
    expect(text(row)).toBe("unit cost not measured: cost lab not available: no supplier quotes configured");
    expect(hasClass(row, "simlab__series-target--not-measured")).toBe(true);
    expect(findAll(row, (n) => hasClass(n, "simlab__point"))).toEqual([]);
    expect(text(row)).not.toMatch(/\b0\b|met\b/);
  });

  it("leaves a measurement without provenance out of the series", () => {
    const { source, tick } = liveRun();
    tick(30);
    const s = source.getStatus();
    (s.attempts[2]!.measurements[0] as unknown as { provenance: unknown }).provenance = undefined;
    const tree = render(<SimulatorLabView status={s} targets={source.job.targets} />);
    const row = findAll(metrics(tree), (n) => hasClass(n, "simlab__series-target"))[0]!;
    expect(findAll(row, (n) => hasClass(n, "simlab__point")).map((p) => p.attrs["data-round"])).toEqual(["1", "5"]);
    expect(text(row)).not.toMatch(/121|short by 1 MPa/);
  });

  it("does not let a value from a lab the run lacks count as an improvement and hide the spinning warning", () => {
    // Every round is kept but neither peak stress nor mass ever improves.
    const FLAT: MockScriptStep[] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => step(n, 168, 231, "kept"));
    // The same run, except the source credits a falling unit cost to cost-model,
    // which this run lists as not available.
    const doctor = (st: SimLabStatus): SimLabStatus => {
      const out = structuredClone(st);
      out.attempts.forEach((a, k) => {
        a.measurements = a.measurements.map((m) =>
          m.name === "unit cost"
            ? { name: "unit cost", value: 10 - k, unit: "USD", provenance: { lab: "cost-model", runId: `quote-${k}`, at: "2026-12-18T10:00:00Z" } }
            : m,
        );
      });
      return out;
    };
    const runOf = (wrap: boolean) => {
      let clock = Date.parse("2026-12-18T10:00:00Z");
      let fn = null as (() => void) | null;
      const scheduler: MockScheduler = { set: (f) => ((fn = f), 1), clear: () => (fn = null) };
      const real = createMockSimLabSource({ now: () => clock, scheduler, tickMs: 1000, script: FLAT });
      const source: SimLabSource = wrap
        ? {
            job: real.job,
            caps: () => real.caps(),
            getStatus: () => doctor(real.getStatus()),
            subscribe: (l) => real.subscribe((e) => l(e.type === "status" ? { ...e, status: doctor(e.status) } : e)),
            pause: () => real.pause(),
            resume: () => real.resume(),
            stop: () => real.stop(),
            setBudget: (b) => real.setBudget(b),
          }
        : real;
      const lab = mount(source);
      const seen: Array<string | null> = [];
      for (let round = 1; round <= 8; round++) {
        clock += 1000;
        fn?.();
        clock += 1000;
        fn?.();
        const w = warning(render(lab.element()));
        seen.push(w ? text(w) : null);
      }
      return { seen, tree: render(lab.element()) };
    };
    const honest = runOf(false);
    const doctored = runOf(true);
    expect(honest.seen.some((w) => w !== null)).toBe(true);
    expect(doctored.seen).toEqual(honest.seen);
    expect(text(doctored.tree)).not.toMatch(/\b[0-9] USD from cost-model/);
  });

  it("warns that the run looks like it is spinning once rounds without improvement and cost both climb", () => {
    const { source, tick, panel } = liveRun(SPIN);
    const seen: Array<string | null> = [];
    for (let round = 1; round <= 6; round++) {
      tick(2);
      const s = source.getStatus();
      expect(s.attempts.length).toBe(round);
      const w = warning(panel());
      seen.push(w ? text(w) : null);
      if (w) {
        expect(text(w)).toMatch(
          new RegExp(`^This looks like it is spinning: ${roundsSince(s, source.job.targets)} rounds without improvement while cost keeps climbing`),
        );
        expect(text(w)).toContain(`model calls ${s.budget.used.modelCalls - 2} → ${s.budget.used.modelCalls}`);
      }
    }
    // Round 1 improved; rounds 2 and 3 are still recent; from round 4 it spins.
    expect(seen.map((x) => x !== null)).toEqual([false, false, false, true, true, true]);
  });

  it("does not warn when the run improved recently", () => {
    const { tick, panel } = liveRun();
    for (let i = 0; i < 30; i++) {
      tick(1);
      expect(warning(panel())).toBeUndefined();
    }
  });

  it("does not warn when cost is flat, or when rounds without improvement are flat", () => {
    const { source, tick } = liveRun(SPIN);
    tick(10);
    const s = source.getStatus();
    const targets = source.job.targets;
    const flatCost: SimLabRound[] = [
      { round: 4, roundsSinceImprovement: 3, modelCalls: 10, wallClockMs: 10000 },
      { round: 5, roundsSinceImprovement: 4, modelCalls: 10, wallClockMs: 10000 },
    ];
    expect(warning(render(<SimulatorLabView status={s} targets={targets} history={flatCost} />))).toBeUndefined();
    const flatRounds: SimLabRound[] = [
      { round: 4, roundsSinceImprovement: 4, modelCalls: 8, wallClockMs: 8000 },
      { round: 5, roundsSinceImprovement: 4, modelCalls: 10, wallClockMs: 10000 },
    ];
    expect(warning(render(<SimulatorLabView status={s} targets={targets} history={flatRounds} />))).toBeUndefined();
    const climbing: SimLabRound[] = [
      { round: 4, roundsSinceImprovement: 3, modelCalls: 8, wallClockMs: 8000 },
      { round: 5, roundsSinceImprovement: 4, modelCalls: 10, wallClockMs: 10000 },
    ];
    expect(warning(render(<SimulatorLabView status={s} targets={targets} history={climbing} />))).toBeDefined();
  });

  it("does not warn with no attempts, whatever the history says", () => {
    const { source } = liveRun(SPIN);
    const climbing: SimLabRound[] = [
      { round: 4, roundsSinceImprovement: 3, modelCalls: 8, wallClockMs: 8000 },
      { round: 5, roundsSinceImprovement: 4, modelCalls: 10, wallClockMs: 10000 },
    ];
    expect(warning(render(<SimulatorLabView status={source.getStatus()} targets={source.job.targets} history={climbing} />))).toBeUndefined();
  });

  it("keeps 'predicted, never made' for screened-out candidates", () => {
    const { tick, panel } = liveRun();
    tick(30);
    const screened = text(byClass(panel(), "simlab__screened")!);
    expect(screened).toContain("Switch the housing to glass-filled nylon — predicted, never made");
    expect(readFileSync(join(__dirname, "../src/features/projects/CandidateTree.tsx"), "utf8")).toContain("newly designed — predicted, never made");
  });
});

describe("Simulator Lab screening rejections", () => {
  const notLogged: MockScriptStep = {
    kind: "screen",
    rejection: {
      change: "Hollow out the mounting boss",
      reason: "Screen gave up before predicting",
      predictedMargin: {
        target: "peak stress",
        value: null,
        unit: "MPa",
        basis: "predicted",
        predictedBy: "stress surrogate model",
        note: "margin not logged: the screen timed out",
      },
    },
  };

  function liveRun(script?: MockScriptStep[]) {
    let clock = Date.parse("2026-12-18T10:00:00Z");
    let fn: (() => void) | null = null;
    const scheduler: MockScheduler = { set: (f) => ((fn = f), 1), clear: () => (fn = null) };
    const source = createMockSimLabSource({ now: () => clock, scheduler, tickMs: 1000, script });
    const lab = mount(source);
    const tick = (n = 1) => {
      for (let i = 0; i < n; i++) {
        clock += 1000;
        fn?.();
      }
    };
    return { source, lab, tick, panel: () => render(lab.element()) };
  }
  const section = (tree: El) => byClass(tree, "simlab__screened")!;
  const items = (tree: El) => findAll(section(tree), (n) => hasClass(n, "simlab__rejection"));
  const count = (tree: El) => text(byClass(section(tree), "simlab__screened-count")!);
  const newestFirst = (s: SimLabStatus): SimLabScreeningRejection[] => [...s.screeningRejections].reverse();

  it("has an empty state and a count of zero before anything is screened out", () => {
    const { panel } = liveRun();
    const tree = panel();
    expect(count(tree)).toBe("Screened out: 0");
    expect(text(section(tree))).toMatch(/Nothing screened out yet/);
    expect(items(tree)).toEqual([]);
  });

  it("lists every rejection the source holds, newest first, as each arrives", () => {
    const { source, tick, panel } = liveRun();
    const lengths: number[] = [];
    for (let i = 0; i < 16; i++) {
      const s = source.getStatus();
      const tree = panel();
      expect(items(tree).map((li) => text(byClass(li, "simlab__rejection-change")!))).toEqual(newestFirst(s).map((r) => r.change));
      lengths.push(items(tree).length);
      tick(1);
    }
    expect(lengths[0]).toBe(0);
    expect(lengths[lengths.length - 1]).toBe(2);
  });

  it("counts exactly the rejections the source holds, the same as 'expensive evaluations saved by screening'", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const s = source.getStatus();
    const tree = panel();
    expect(count(tree)).toBe(`Screened out: ${s.screeningRejections.length}`);
    const saved = findAll(byClass(tree, "simlab__metrics")!, (n) => hasClass(n, "simlab__metric")).find((d) =>
      text(d).startsWith("Expensive evaluations saved by screening"),
    )!;
    expect(text(saved)).toBe(`Expensive evaluations saved by screening ${s.screeningRejections.length}`);
  });

  it("shows each logged margin exactly as the source logged it: value, unit, target and predictor, with the reason", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const s = source.getStatus();
    const li = items(panel());
    newestFirst(s).forEach((r, i) => {
      const m = r.predictedMargin;
      expect(m.value).not.toBeNull();
      if (m.value === null) return;
      const margin = byClass(li[i]!, "simlab__margin")!;
      expect(margin.attrs["data-margin"]).toBe("logged");
      expect(margin.attrs["data-value"]).toBe(String(m.value));
      expect(text(margin)).toBe(
        `predicted margin ${m.value} ${m.unit} on ${m.target} (a prediction, not a measurement), predicted by ${m.predictedBy}`,
      );
      expect(text(byClass(li[i]!, "simlab__rejection-reason")!)).toBe(`Screened out: ${r.reason}`);
    });
  });

  it("shows a rejection with no logged margin as 'margin not logged: <reason>', never a number or zero", () => {
    const { source, tick, panel } = liveRun([notLogged]);
    tick(1);
    const s = source.getStatus();
    expect(s.screeningRejections.length).toBe(1);
    const li = items(panel())[0]!;
    const margin = byClass(li, "simlab__margin")!;
    expect(margin.attrs["data-margin"]).toBe("not-logged");
    expect("data-value" in margin.attrs).toBe(false);
    expect(text(margin)).toBe("margin not logged: the screen timed out (stress surrogate model)");
    expect(text(margin)).not.toMatch(/\d/);
    expect(text(li)).toContain("Hollow out the mounting boss — predicted, never made");
  });

  it("labels every rejection 'predicted, never made' and never styles or counts it as a measurement", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const s = source.getStatus();
    const tree = panel();
    const sec = section(tree);
    expect(items(tree).length).toBe(s.screeningRejections.length);
    for (const li of items(tree)) {
      expect(text(byClass(li, "simlab__predicted-label")!)).toBe("predicted, never made");
      expect(hasClass(li, "simlab__predicted")).toBe(true);
    }
    expect(findAll(sec, (n) => hasClass(n, "simlab__value") || hasClass(n, "simlab__measurement") || n.attrs["data-state"] === "measured")).toEqual([]);
    // Not measured cells, not attempts, not attempt results.
    expect(text(byClass(tree, "simlab__archive-filled")!)).toBe(`Archive cells filled: ${s.progress.archive.measured} of ${s.archive.cells.length}`);
    const attempts = text(byClass(tree, "simlab__attempts")!);
    for (const r of s.screeningRejections) {
      expect(s.attempts.some((a) => a.change === r.change)).toBe(false);
      expect(attempts).not.toContain(r.change);
      expect(text(find(tree, (n) => n.tag === "table")!)).not.toContain(r.change);
    }
    const attemptsMetric = findAll(byClass(tree, "simlab__metrics")!, (n) => hasClass(n, "simlab__metric")).find((d) => text(d).startsWith("Attempts "))!;
    expect(text(attemptsMetric)).toBe(`Attempts ${s.attempts.length}`);
  });

  it("keeps every number in the list traceable to the source's log", () => {
    const { source, tick, panel } = liveRun();
    tick(30);
    const s = source.getStatus();
    let rest = text(section(panel()));
    const given = s.screeningRejections.flatMap((r) => [r.change, r.reason, r.predictedMargin.target, r.predictedMargin.predictedBy ?? ""]);
    for (const g of given.filter(Boolean).sort((a, b) => b.length - a.length)) rest = rest.split(g).join(" ");
    const numbers = (rest.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).sort((a, b) => a - b);
    const logged = s.screeningRejections.flatMap((r) => (r.predictedMargin.value === null ? [] : [r.predictedMargin.value]));
    expect(numbers).toEqual([s.screeningRejections.length, ...logged].sort((a, b) => a - b));
  });

  // A source the panel does not control can send a margin that breaks the
  // declared shape. Whatever arrives, the line reads "margin not logged:
  // <reason>", is never empty, and never shows a number or a confident margin.
  it("reads any margin it cannot trust as 'margin not logged: <reason>', never empty and never a confident margin", () => {
    const { source, tick } = liveRun();
    tick(30);
    const base = source.getStatus();
    expect(base.screeningRejections.length).toBeGreaterThan(0);
    const logged = base.screeningRejections[0]!.predictedMargin;
    const cases: Array<[string, unknown, string]> = [
      ["value null, with its note", { ...logged, value: null, note: "margin not logged: the screen timed out" }, "margin not logged: the screen timed out"],
      ["value null, no note", { ...logged, value: null }, "margin not logged: no margin recorded"],
      ["value null, empty note", { ...logged, value: null, note: "" }, "margin not logged: no margin recorded"],
      ["value undefined", { ...logged, value: undefined }, "margin not logged: no margin recorded"],
      ["value missing", (({ value: _v, ...rest }) => rest)(logged as { value: unknown }), "margin not logged: no margin recorded"],
      ["value NaN", { ...logged, value: Number.NaN }, "margin not logged: no margin recorded"],
      ["value Infinity", { ...logged, value: Number.POSITIVE_INFINITY }, "margin not logged: no margin recorded"],
      ["value a string", { ...logged, value: "4" }, "margin not logged: no margin recorded"],
      ["no margin object", undefined, "margin not logged: no margin recorded"],
      ["margin null", null, "margin not logged: no margin recorded"],
      ["note a number", { ...logged, value: null, note: 42 }, "margin not logged: no margin recorded"],
      ["note an object", { ...logged, value: null, note: { reason: "x" } }, "margin not logged: no margin recorded"],
      ["note without the prefix", { ...logged, value: null, note: "the screen timed out" }, "margin not logged: the screen timed out"],
      ["note only the prefix", { ...logged, value: null, note: "margin not logged: " }, "margin not logged: no margin recorded"],
    ];
    for (const [name, margin, reads] of cases) {
      const s = structuredClone(base);
      (s.screeningRejections[0] as unknown as { predictedMargin: unknown }).predictedMargin = margin;
      const tree = render(<SimulatorLabView status={s} targets={source.job.targets} />);
      const item = items(tree).find((li) => text(li).includes(s.screeningRejections[0]!.change))!;
      const span = byClass(item, "simlab__margin")!;
      const t = text(span);
      expect([name, span.attrs["data-margin"]]).toEqual([name, "not-logged"]);
      expect([name, span.attrs["data-value"]]).toEqual([name, undefined]);
      expect([name, t.startsWith(reads)]).toEqual([name, true]);
      expect([name, t.replace(/^margin not logged:/, "").trim().length > 0]).toEqual([name, true]);
      expect([name, t]).not.toEqual([name, expect.stringMatching(/predicted margin|NaN|Infinity|undefined|null|\[object/)]);
      // It stays a prediction that was never made.
      expect([name, text(item)]).toEqual([name, expect.stringContaining("— predicted, never made")]);
      expect([name, hasClass(span, "simlab__value") || findAll(item, (n) => hasClass(n, "simlab__value")).length > 0]).toEqual([name, false]);
    }
  });

  it("names the predictor beside a margin not logged only when the source gave one as text", () => {
    const { source, tick } = liveRun();
    tick(30);
    const base = source.getStatus();
    const logged = base.screeningRejections[0]!.predictedMargin;
    const read = (predictedBy: unknown) => {
      const s = structuredClone(base);
      (s.screeningRejections[0] as unknown as { predictedMargin: unknown }).predictedMargin = { ...logged, value: null, note: "margin not logged: the screen timed out", predictedBy };
      return text(byClass(items(render(<SimulatorLabView status={s} />)).find((li) => text(li).includes(s.screeningRejections[0]!.change))!, "simlab__margin")!);
    };
    expect(read("stress surrogate model")).toBe("margin not logged: the screen timed out (stress surrogate model)");
    expect(read(null)).toBe("margin not logged: the screen timed out");
    expect(read(7)).toBe("margin not logged: the screen timed out");
    expect(read("")).toBe("margin not logged: the screen timed out");
  });
});

describe("Simulator Lab controls", () => {
  type Controls = {
    onPause: () => Promise<void>;
    onResume: () => Promise<void>;
    onStop: () => Promise<void>;
    onDraft: (field: "wallClockS" | "modelCalls" | "maxAttempts", value: string) => void;
    onApplyBudget: () => Promise<void>;
  };
  function liveRun(opts: { budget?: Partial<SimLabBudget>; wrap?: (s: SimLabSource) => SimLabSource } = {}) {
    let clock = Date.parse("2026-12-18T10:00:00Z");
    let fn: (() => void) | null = null;
    const scheduler: MockScheduler = { set: (f) => ((fn = f), 1), clear: () => (fn = null) };
    const real = createMockSimLabSource({ now: () => clock, scheduler, tickMs: 1000, budget: opts.budget });
    const source = opts.wrap ? opts.wrap(real) : real;
    const lab = mount(source);
    const tick = (n = 1) => {
      for (let i = 0; i < n; i++) {
        clock += 1000;
        fn?.();
      }
    };
    const controls = () => (lab.element().props as { controls: Controls }).controls;
    const tree = () => render(lab.element());
    return { source: real, lab, tick, controls, tree };
  }
  const section = (tree: El) => byClass(tree, "simlab__controls")!;
  const button = (tree: El, action: string) => find(section(tree), (n) => n.tag === "button" && n.attrs["data-action"] === action)!;
  const enabled = (tree: El) =>
    Object.fromEntries(["pause", "resume", "stop"].map((a) => [a, !("disabled" in button(tree, a).attrs)]));
  const alerts = (tree: El) => findAll(section(tree), (n) => n.attrs.role === "alert").map(text);
  const wrapWith = (overrides: Partial<SimLabSource>) => (s: SimLabSource): SimLabSource => ({
    job: s.job,
    caps: () => s.caps(),
    getStatus: () => s.getStatus(),
    subscribe: (l) => s.subscribe(l),
    pause: () => s.pause(),
    resume: () => s.resume(),
    stop: () => s.stop(),
    setBudget: (b) => s.setBudget(b),
    ...overrides,
  });
  const STATE_TEXT = { idle: "Not started", running: "Running", paused: "Paused", stopped: "Ended" } as const;

  it("enables Pause, Resume and Stop to match the run state, and shows that state plainly", async () => {
    const { source, controls, tree, tick } = liveRun();
    tick(1);
    const check = (pause: boolean, resume: boolean, stop: boolean) => {
      const t = tree();
      expect(enabled(t)).toEqual({ pause, resume, stop });
      expect(text(byClass(section(t), "simlab__control-state")!)).toBe(`Run state: ${STATE_TEXT[source.getStatus().state]}`);
    };
    expect(source.getStatus().state).toBe("running");
    check(true, false, true);
    await controls().onPause();
    expect(source.getStatus().state).toBe("paused");
    check(false, true, true);
    await controls().onResume();
    expect(source.getStatus().state).toBe("running");
    check(true, false, true);
    await controls().onStop();
    expect(source.getStatus().state).toBe("stopped");
    check(false, false, false);
    expect(text(section(tree()))).toContain("This run has ended and cannot be resumed.");
  });

  // The panel's own elements, with every component expanded, so a test can
  // call the onClick, onChange and onSubmit a person would trigger.
  type HostEl = { type: unknown; props: Record<string, any> };
  const hosts = (el: unknown, acc: HostEl[] = []): HostEl[] => {
    if (Array.isArray(el)) el.forEach((e) => hosts(e, acc));
    else if (el && typeof el === "object" && "props" in el) {
      const e = el as HostEl;
      if (typeof e.type === "function") hosts((e.type as (p: unknown) => unknown)(e.props), acc);
      else {
        acc.push(e);
        hosts(e.props.children, acc);
      }
    }
    return acc;
  };
  const flush = () => new Promise((r) => setImmediate(r));

  it("calls the matching source method from Pause, Resume, Stop and each budget field, through the rendered controls", async () => {
    const calls: string[] = [];
    const budgets: Array<Partial<SimLabBudget>> = [];
    // Spies that record each call, then pass it through to the mock.
    const run = liveRun({
      wrap: (s) =>
        wrapWith({
          pause: () => (calls.push("pause"), s.pause()),
          resume: () => (calls.push("resume"), s.resume()),
          stop: () => (calls.push("stop"), s.stop()),
          setBudget: (b) => (calls.push("setBudget"), budgets.push(b), s.setBudget(b)),
        })(s),
    });
    run.tick(1);
    const els = () => hosts(run.lab.element());
    const click = async (action: string) => {
      const b = els().find((e) => e.type === "button" && e.props["data-action"] === action);
      expect([action, b !== undefined]).toEqual([action, true]);
      b!.props.onClick();
      await flush();
    };

    await click("pause");
    expect(calls).toEqual(["pause"]);
    expect(run.source.getStatus().state).toBe("paused");
    await click("resume");
    expect(calls).toEqual(["pause", "resume"]);
    expect(run.source.getStatus().state).toBe("running");

    const fields: Array<[BudgetField, string, Partial<SimLabBudget>]> = [
      ["wallClockS", "120", { wallClockMs: 120000 }],
      ["modelCalls", "30", { modelCalls: 30 }],
      ["maxAttempts", "9", { maxAttempts: 9 }],
    ];
    for (const [field, value, sent] of fields) {
      const input = els().find((e) => e.type === "input" && e.props.name === field);
      expect([field, input !== undefined]).toEqual([field, true]);
      input!.props.onChange({ target: { value } });
      const form = els().find((e) => e.type === "form")!;
      form.props.onSubmit({ preventDefault: () => undefined });
      await flush();
      expect([field, budgets[budgets.length - 1]]).toEqual([field, sent]);
    }
    expect(run.source.getStatus().budget.limits).toMatchObject({ wallClockMs: 120000, modelCalls: 30, maxAttempts: 9 });

    await click("stop");
    expect(calls).toEqual(["pause", "resume", "setBudget", "setBudget", "setBudget", "stop"]);
    expect(run.source.getStatus().state).toBe("stopped");
  });

  it("cannot resume a finished run, even if asked directly", async () => {
    const { source, controls, tree, tick } = liveRun();
    tick(30);
    expect(source.getStatus().state).toBe("stopped");
    expect(enabled(tree())).toEqual({ pause: false, resume: false, stop: false });
    await controls().onResume();
    expect(source.getStatus().state).toBe("stopped");
    expect(alerts(tree())).toEqual(["This run has ended and cannot be resumed."]);
    expect(text(byClass(section(tree()), "simlab__control-state")!)).toBe("Run state: Ended");
  });

  it("disables a control the source says it cannot do", () => {
    const { tree } = liveRun({ wrap: (s) => wrapWith({ caps: () => ({ ...s.caps(), canPause: false }) })(s) });
    const t = tree();
    expect(enabled(t).pause).toBe(false);
    expect(text(section(t))).toContain("This source cannot pause a run.");
  });

  it("shows each cap next to what is used, as getStatus() has them, never a cap shown low", async () => {
    const { source, tree, tick } = liveRun({ budget: { wallClockMs: 1500 } });
    tick(1);
    const s = source.getStatus();
    const line = (f: string) => text(find(section(tree()), (n) => n.attrs["data-budget"] === f)!);
    expect(line("wallClock")).toBe("Wall-clock: 1 s used of 2 s");
    expect(line("modelCalls")).toBe(`Model calls: ${s.budget.used.modelCalls} used of ${s.budget.limits.modelCalls}`);
    expect(line("maxAttempts")).toBe(`Attempts: ${s.budget.used.attempts} used of ${s.budget.limits.maxAttempts}`);
  });

  it("applies valid budget limits through the source and shows the new caps", async () => {
    let calls: Array<Partial<SimLabBudget>> = [];
    const spy = liveRun({ wrap: (s) => wrapWith({ setBudget: (b) => ((calls = [...calls, b]), s.setBudget(b)) })(s) });
    spy.controls().onDraft("wallClockS", "300");
    spy.controls().onDraft("modelCalls", " 25 ");
    spy.controls().onDraft("maxAttempts", "8");
    await spy.controls().onApplyBudget();
    expect(calls).toEqual([{ wallClockMs: 300000, modelCalls: 25, maxAttempts: 8 }]);
    expect(spy.source.getStatus().budget.limits).toEqual({ wallClockMs: 300000, modelCalls: 25, maxAttempts: 8 });
    const line = (f: string) => text(find(section(spy.tree()), (n) => n.attrs["data-budget"] === f)!);
    expect(line("wallClock")).toMatch(/ of 5 min$/);
    expect(line("modelCalls")).toMatch(/ of 25$/);
    expect(line("maxAttempts")).toMatch(/ of 8$/);
    expect(alerts(spy.tree())).toEqual([]);
    // An empty field leaves that limit as it is.
    spy.controls().onDraft("modelCalls", "30");
    await spy.controls().onApplyBudget();
    expect(calls[1]).toEqual({ modelCalls: 30 });
    expect(spy.source.getStatus().budget.limits).toEqual({ wallClockMs: 300000, modelCalls: 30, maxAttempts: 8 });
  });

  it("rejects zero, negative, fractional, non-numeric and over-ceiling limits with an error, and sends nothing", async () => {
    let sent = 0;
    const run = liveRun({ wrap: (s) => wrapWith({ setBudget: (b) => ((sent += 1), s.setBudget(b)) })(s) });
    const before = run.source.getStatus().budget.limits;
    const bad: Array<["wallClockS" | "modelCalls" | "maxAttempts", string, RegExp]> = [
      ["modelCalls", "0", /Model calls must be above zero/],
      ["modelCalls", "-5", /Model calls must be a whole number/],
      ["maxAttempts", "2.5", /Max attempts must be a whole number/],
      ["maxAttempts", "NaN", /Max attempts must be a whole number/],
      ["wallClockS", "abc", /Wall-clock must be a whole number of seconds/],
      ["wallClockS", "1e3", /Wall-clock must be a whole number of seconds/],
      ["modelCalls", "999999", /Model calls must be at most 2000/],
      ["wallClockS", "999999", /Wall-clock must be at most 4 h 0 min/],
    ];
    for (const [field, value, message] of bad) {
      run.controls().onDraft("wallClockS", "");
      run.controls().onDraft("modelCalls", "");
      run.controls().onDraft("maxAttempts", "");
      run.controls().onDraft(field, value);
      await run.controls().onApplyBudget();
      const t = run.tree();
      expect(alerts(t).join(" ")).toMatch(message);
      const input = find(section(t), (n) => n.tag === "input" && n.attrs.name === field)!;
      expect(input.attrs["aria-invalid"]).toBe("true");
      expect(input.attrs["aria-describedby"]).toBeTruthy();
    }
    expect(sent).toBe(0);
    expect(run.source.getStatus().budget.limits).toEqual(before);
  });

  it("asks for a value when every budget field is empty", async () => {
    let sent = 0;
    const run = liveRun({ wrap: (s) => wrapWith({ setBudget: (b) => ((sent += 1), s.setBudget(b)) })(s) });
    await run.controls().onApplyBudget();
    expect(alerts(run.tree())).toEqual(["Enter at least one new limit."]);
    expect(sent).toBe(0);
  });

  it("shows a plain error when the source fails, and never claims the action worked", async () => {
    const run = liveRun({
      wrap: wrapWith({
        pause: () => {
          throw new Error("bridge offline");
        },
        stop: () => Promise.reject(new Error("main process did not answer")),
        setBudget: () => Promise.reject(new Error("budget channel missing")),
      }),
    });
    await run.controls().onPause();
    let t = run.tree();
    expect(run.source.getStatus().state).toBe("running");
    expect(alerts(t)).toEqual(["Could not pause: bridge offline. The run is still running."]);
    expect(text(byClass(section(t), "simlab__control-state")!)).toBe("Run state: Running");
    await run.controls().onStop();
    t = run.tree();
    expect(alerts(t)).toEqual(["Could not stop: main process did not answer. The run is still running."]);
    expect(run.source.getStatus().state).toBe("running");
    const before = run.source.getStatus().budget.limits;
    run.controls().onDraft("modelCalls", "25");
    await run.controls().onApplyBudget();
    t = run.tree();
    expect(alerts(t)).toEqual(["Could not change the budget: budget channel missing. The limits are unchanged."]);
    expect(run.source.getStatus().budget.limits).toEqual(before);
    expect(text(find(section(t), (n) => n.attrs["data-budget"] === "modelCalls")!)).toMatch(new RegExp(` of ${before.modelCalls}$`));
    expect(text(section(t))).not.toMatch(/paused|stopped|applied|updated/i);
  });

  it("is keyboard accessible, with labelled buttons and inputs", () => {
    const { tree } = liveRun();
    const sec = section(tree());
    expect(sec.attrs["aria-label"]).toBe("Run controls");
    for (const b of findAll(sec, (n) => n.tag === "button")) {
      expect(b.attrs["aria-label"]).toBeTruthy();
      expect(b.attrs.tabindex).toBeUndefined();
    }
    expect(findAll(sec, (n) => n.tag === "button").map((b) => b.attrs.type)).toEqual(["button", "button", "button", "submit"]);
    const form = find(sec, (n) => n.tag === "form")!;
    expect(form.attrs["aria-label"]).toBe("Budget limits");
    for (const input of findAll(sec, (n) => n.tag === "input")) {
      const label = find(sec, (n) => n.tag === "label" && n.attrs.for === input.attrs.id);
      expect(label).toBeDefined();
      // HTML attribute names are case-insensitive; React writes "inputMode".
      expect(input.attrs.inputmode ?? input.attrs.inputMode).toBe("numeric");
    }
  });

  it("keeps 'predicted, never made' for screened-out candidates", () => {
    const { tick, tree } = liveRun();
    tick(30);
    expect(text(byClass(tree(), "simlab__screened")!)).toContain("— predicted, never made");
  });
});

describe("Simulator Lab mock source note", () => {
  const NOTE =
    "Running on a mock source. The Simulator Lab is not connected to the labs yet, so every number here comes from a built-in example run, not from a lab.";

  it("says plainly, at the top of the panel, that it is running on a mock source", () => {
    const source = createMockSimLabSource({ scheduler: { set: () => 1, clear: () => undefined } });
    expect(source.mock).toBe(true);
    const lab = mount(source);
    const tree = render(lab.element());
    const note = byClass(tree, "simlab__mock-note");
    expect(note).toBeDefined();
    expect(text(note!)).toBe(NOTE);
    expect(note!.attrs.role).toBe("note");
    // First thing in the panel, before the header.
    expect(kids(byClass(tree, "simlab")!)[0]).toBe(note);
    lab.unmount();
  });

  it("does not show the note for a source that does not say it is a mock", () => {
    const mock = createMockSimLabSource({ scheduler: { set: () => 1, clear: () => undefined } });
    const plain: SimLabSource = {
      job: mock.job,
      caps: () => mock.caps(),
      getStatus: () => mock.getStatus(),
      subscribe: (l) => mock.subscribe(l),
      pause: () => mock.pause(),
      resume: () => mock.resume(),
      stop: () => mock.stop(),
      setBudget: (b) => mock.setBudget(b),
    };
    const lab = mount(plain);
    const tree = render(lab.element());
    expect(byClass(tree, "simlab__mock-note")).toBeUndefined();
    expect(text(tree)).not.toContain("mock source");
    lab.unmount();
  });
});
