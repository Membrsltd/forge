// The Simulator Lab panel shell: its header says what the run is doing and
// what it has used, it lists which labs this run has and which it does not,
// and it never shows a number a lab did not produce.
import { describe, expect, it } from "@jest/globals";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { byClass, render, text } from "./html";
import { SimulatorLab, SimulatorLabView } from "../src/features/simulator-lab/SimulatorLab";
import { createMockSimLabSource, type MockScheduler } from "../src/features/simulator-lab/mockSimLabSource";
import type {
  SimLabBudget,
  SimLabEvent,
  SimLabSource,
  SimLabStatus,
} from "../src/features/simulator-lab/simlabContract";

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
  return { shown, unmount: () => cleanups.splice(0).forEach((c) => c()) };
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
