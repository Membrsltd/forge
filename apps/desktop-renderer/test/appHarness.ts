// Drives the real App through a small hooks shim, without a browser: it
// renders App's element tree, runs its effects, and lets a test call the
// props of the Sidebar and of the page App shows. Status events are pushed
// through the onAnalysisStatus callback App registers.
import React from "react";

type Job = { id: string; projectId: string; status: string; stages: Record<string, string> };
export type HarnessOptions = {
  projects: { id: string; name: string; createdAt: string; updatedAt: string; draftUpdatedAt: string | null; lastRunAt: string | null }[];
  /** The latest job per project, as getLatestJob returns it on start. */
  latestJobs?: Record<string, Job>;
  /** The latest saved report per project, as getLatestReport returns it. */
  reports?: Record<string, unknown>;
};

type Element = { type: unknown; key: string | null; props: Record<string, any> };
const internals = (React as any).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;

const walk = (el: unknown, acc: Element[] = []): Element[] => {
  if (Array.isArray(el)) el.forEach((e) => walk(e, acc));
  else if (el && typeof el === "object" && "props" in el) {
    const e = el as Element;
    acc.push(e);
    if (e.props.children) walk(e.props.children, acc);
  }
  return acc;
};

// A hooks shim for one function component: render() calls it with its own
// state, and settle() runs its effects and lets their promises resolve.
const createDriver = (run: () => unknown) => {
  const state: unknown[] = [];
  const deps: unknown[][] = [];
  let index = 0;
  let pending: (() => unknown)[] = [];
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
    useLayoutEffect() {
      index++;
    },
    useRef(v: unknown) {
      const k = index++;
      if (!(k in state)) state[k] = { current: v };
      return state[k];
    },
    useCallback(f: unknown, ds?: unknown[]) {
      const k = index++;
      if (!(k in state) || !same(deps[k], ds)) {
        state[k] = f;
        deps[k] = ds as unknown[];
      }
      return state[k];
    },
    useMemo(f: () => unknown, ds?: unknown[]) {
      const k = index++;
      if (!(k in state) || !same(deps[k], ds)) {
        state[k] = f();
        deps[k] = ds as unknown[];
      }
      return state[k];
    },
    useContext: () => undefined,
    useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  };
  const render = () => {
    index = 0;
    const previous = internals.ReactCurrentDispatcher.current;
    internals.ReactCurrentDispatcher.current = dispatcher;
    try {
      return run();
    } finally {
      internals.ReactCurrentDispatcher.current = previous;
    }
  };
  const settle = async () => {
    for (let n = 0; n < 6; n++) {
      render();
      const effects = pending;
      pending = [];
      effects.forEach((f) => f());
      for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r));
    }
  };
  return { render, settle };
};

/** Drives one element App renders (such as a page) through its own hooks. */
export const drive = async (element: { type: unknown; props: Record<string, any> }) => {
  const { render, settle } = createDriver(() => (element.type as (p: unknown) => unknown)(element.props));
  await settle();
  return { tree: () => render(), elements: () => walkAll(render()), settle };
};

// Like walk, but also looks inside plain-object props (such as an action
// object holding a button), so every element the component made is found.
export const walkAll = (el: unknown, acc: Element[] = []): Element[] => {
  if (Array.isArray(el)) el.forEach((e) => walkAll(e, acc));
  else if (el && typeof el === "object" && "props" in el) {
    const e = el as Element;
    acc.push(e);
    for (const v of Object.values(e.props)) if (v && typeof v === "object") walkAll(v, acc);
  } else if (el && typeof el === "object") {
    for (const v of Object.values(el)) if (v && typeof v === "object") walkAll(v, acc);
  }
  return acc;
};

export const startApp = async ({ projects, latestJobs = {}, reports = {} }: HarnessOptions) => {
  let statusCallback: ((payload: unknown) => void) | null = null;
  const forge = new Proxy(
    {},
    {
      get: (_target, key: string) => {
        if (key === "then" || key === "__webMode") return undefined;
        return (...args: any[]) => {
          if (key === "onAnalysisStatus") {
            statusCallback = args[0];
            return () => undefined;
          }
          if (key === "onShellCommand") return () => undefined;
          if (key === "listProjects") return Promise.resolve(projects);
          if (key === "getLatestJob") return Promise.resolve(latestJobs[args[0]] ?? null);
          if (key === "getLatestReport") return Promise.resolve(reports[args[0]] ?? null);
          if (key === "getConfig") return Promise.resolve({ llmProvider: "openai", openaiApiKey: "sk-test" });
          if (key === "getProjectSettings") return Promise.resolve({ disclaimerAcceptedAt: "2026-01-01" });
          return Promise.resolve(null);
        };
      },
    },
  );
  const stored: Record<string, string> = { "forge.setupSeen": "1" };
  const g = globalThis as Record<string, unknown>;
  g.window = {
    forge,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    localStorage: { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => (stored[k] = v) },
    matchMedia: () => ({ matches: true }),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  g.document = { title: "", addEventListener: () => undefined, removeEventListener: () => undefined };

  // Required here, after the globals exist.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { App } = require("../src/App") as { App: () => React.ReactElement };

  const { render, settle } = createDriver(() => App());
  await settle();

  const elements = () => walk(render());
  const sidebar = () => elements().find((e) => (e.type as { name?: string })?.name === "Sidebar")!;
  const page = () => {
    const shell = elements().find((e) => typeof e.props.className === "string" && e.props.className.startsWith("shell__page"))!;
    return walk(shell.props.children).find((e) => typeof e.type === "function")!;
  };
  const act = async (f: () => unknown) => {
    await f();
    await settle();
  };
  const status = (payload: { jobId: string; projectId: string; jobStatus: string; stages: Record<string, string> }) =>
    act(() => statusCallback?.(payload));
  return { sidebar, page, act, status };
};
