import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";

import {
  fetchChemblByStructure,
  fetchChemblCandidates,
  fetchChemblPotencySpread,
  fetchChemblTarget,
} from "../labs/biomed.js";
import type { ChemblOrigin } from "../labs/biomed.js";
import { createFileCache, isFresh, SAVED_COPY_FRESH_MS } from "../labs/chembl-cache.js";
import type { ChemblCache, SavedCopy } from "../labs/chembl-cache.js";
import { labFetch } from "../labs/lab-fetch.js";
import { guardedRequest } from "../labs/source-failure.js";
import type { SourceFailure } from "../labs/source-failure.js";

/*
 * ChEMBL answered the lab's sorted queries in 6 seconds one morning and 56 to
 * 120 the same afternoon. The lab gave each lookup fifteen seconds, abandoned
 * the slow ones without a word, and ran with no molecules, which the panel
 * could not tell apart from "this target has no data". Twice, while recording.
 *
 * These pin down what replaced that: a timeout that says it was a timeout, one
 * retry for failures that might pass, and a saved copy that is used when
 * ChEMBL cannot be reached and says so.
 */

const reply = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const activity = (id: string, smiles: string, pchembl: number) => ({
  molecule_chembl_id: id,
  canonical_smiles: smiles,
  standard_value: 1,
  standard_type: "IC50",
  pchembl_value: pchembl,
  document_year: 2008,
});
const FAST = { retryDelayMs: 0 };

/** A cache in memory whose clock the test controls. */
const memoryCache = (): ChemblCache & { entries: Map<string, SavedCopy<unknown>>; writes: string[] } => {
  const entries = new Map<string, SavedCopy<unknown>>();
  const writes: string[] = [];
  return {
    entries,
    writes,
    read: <T,>(key: string) => (entries.get(key) as SavedCopy<T> | undefined) ?? null,
    write: <T,>(key: string, value: T) => {
      writes.push(key);
      entries.set(key, { savedAt: new Date().toISOString(), value });
    },
  };
};

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

describe("a timeout is not a cancel, and neither is 'no data'", () => {
  it("fails with a TimeoutError that says how long it waited", async () => {
    const never = () => new Promise<never>(() => undefined);
    const fetchWith = labFetch(never as never, { timeoutMs: 40 });
    await expect(fetchWith("https://example.test/")).rejects.toMatchObject({
      name: "TimeoutError",
      message: expect.stringContaining("took longer than"),
    });
  });

  it("keeps a cancel as a cancel", async () => {
    const never = () => new Promise<never>(() => undefined);
    const controller = new AbortController();
    const pending = labFetch(never as never, { timeoutMs: 10_000 })("https://example.test/", {
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("reports a timeout to the caller as one, so a slow service is not mistaken for an empty one", async () => {
    const seen: SourceFailure[] = [];
    const never = () => new Promise<never>(() => undefined);
    const fetchWith = labFetch(never as never, { timeoutMs: 40 });
    const out = await guardedRequest("ChEMBL", () => fetchWith("https://example.test/"), null, {
      onFailure: (f) => seen.push(f),
    });
    expect(out).toBeNull();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ kind: "network", timedOut: true });
  });

  it("does not report a request the caller stopped itself", async () => {
    const seen: SourceFailure[] = [];
    const controller = new AbortController();
    const never = () => new Promise<never>(() => undefined);
    const call = guardedRequest("ChEMBL", () => labFetch(never as never, { timeoutMs: 10_000 })("https://x.test/", { signal: controller.signal }), null, {
      signal: controller.signal,
      onFailure: (f) => seen.push(f),
    });
    controller.abort();
    await call;
    expect(seen).toEqual([]);
  });
});

describe("one retry, for failures that might pass", () => {
  const target = { targets: [{ target_chembl_id: "CHEMBL230", pref_name: "COX-2" }] };

  it("tries again after a network failure and uses the second answer", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("fetch failed");
      return reply(target);
    };
    const out = await fetchChemblTarget("PTGS2", { ...FAST, fetchImpl: fetchImpl as never });
    expect(out?.targetChemblId).toBe("CHEMBL230");
    expect(calls).toBe(2);
  });

  it.each([429, 500, 503])("tries again after HTTP %i", async (status) => {
    let calls = 0;
    const fetchImpl = async () => (++calls === 1 ? reply({}, status) : reply(target));
    expect((await fetchChemblTarget("PTGS2", { ...FAST, fetchImpl: fetchImpl as never }))?.targetChemblId).toBe("CHEMBL230");
    expect(calls).toBe(2);
  });

  it("does not retry a 404, which will not answer differently a moment later", async () => {
    let calls = 0;
    const fetchImpl = async () => (++calls, reply({}, 404));
    expect(await fetchChemblTarget("PTGS2", { ...FAST, fetchImpl: fetchImpl as never })).toBeNull();
    expect(calls).toBe(1);
  });

  it("does not retry a reply that is not JSON", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => JSON.parse("<html>") };
    };
    await fetchChemblTarget("PTGS2", { ...FAST, fetchImpl: fetchImpl as never });
    expect(calls).toBe(1);
  });

  it("tries only once more, however slow the service is", async () => {
    // ChEMBL's slow days are long, and hammering a free public service that is
    // already struggling makes it worse for everybody.
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      throw new TypeError("fetch failed");
    };
    await fetchChemblTarget("PTGS2", { ...FAST, fetchImpl: fetchImpl as never });
    expect(calls).toBe(2);
  });

  it("never retries a request somebody cancelled", async () => {
    let calls = 0;
    const controller = new AbortController();
    const fetchImpl = async () => {
      calls += 1;
      controller.abort();
      throw new TypeError("fetch failed");
    };
    await fetchChemblTarget("PTGS2", { ...FAST, signal: controller.signal, fetchImpl: fetchImpl as never });
    expect(calls).toBe(1);
  });
});

describe("a saved copy of what ChEMBL last said", () => {
  const found = { targets: [{ target_chembl_id: "CHEMBL230", pref_name: "COX-2" }] };
  const origins: [string, ChemblOrigin][] = [];
  const watch = () => {
    origins.length = 0;
    return (what: string, origin: ChemblOrigin) => origins.push([what, origin]);
  };

  it("writes a good live answer, and calls it live", async () => {
    const cache = memoryCache();
    const out = await fetchChemblTarget("PTGS2", {
      ...FAST,
      cache,
      onOrigin: watch(),
      fetchImpl: (async () => reply(found)) as never,
    });
    expect(out?.targetChemblId).toBe("CHEMBL230");
    expect(cache.writes).toEqual(["target:PTGS2"]);
    expect(origins).toEqual([["the target", { origin: "live" }]]);
  });

  it("uses a copy under a week old without asking ChEMBL at all", async () => {
    const cache = memoryCache();
    cache.entries.set("target:PTGS2", {
      savedAt: daysAgo(2),
      value: { targetChemblId: "CHEMBL230", name: "COX-2", url: "u" },
    });
    let calls = 0;
    const out = await fetchChemblTarget("PTGS2", {
      ...FAST,
      cache,
      onOrigin: watch(),
      fetchImpl: (async () => (++calls, reply(found))) as never,
    });
    expect(out?.targetChemblId).toBe("CHEMBL230");
    expect(calls).toBe(0);
    expect(origins[0]?.[1]).toMatchObject({ origin: "saved", stale: false });
  });

  it("asks again when the copy is a week old or more, and replaces it", async () => {
    const cache = memoryCache();
    cache.entries.set("target:PTGS2", { savedAt: daysAgo(9), value: { targetChemblId: "OLD", name: "x", url: "u" } });
    const out = await fetchChemblTarget("PTGS2", { ...FAST, cache, fetchImpl: (async () => reply(found)) as never });
    expect(out?.targetChemblId).toBe("CHEMBL230");
    expect(cache.writes).toEqual(["target:PTGS2"]);
  });

  it("falls back to an old copy when ChEMBL cannot be reached, and says it is a fallback", async () => {
    const cache = memoryCache();
    cache.entries.set("target:PTGS2", {
      savedAt: daysAgo(30),
      value: { targetChemblId: "CHEMBL230", name: "COX-2", url: "u" },
    });
    const failures: SourceFailure[] = [];
    const out = await fetchChemblTarget("PTGS2", {
      ...FAST,
      cache,
      onOrigin: watch(),
      onFailure: (f) => failures.push(f),
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as never,
    });
    expect(out?.targetChemblId).toBe("CHEMBL230");
    // Still reported: the live failure is the reason a copy was used.
    expect(failures.length).toBeGreaterThan(0);
    expect(origins[0]?.[1]).toMatchObject({ origin: "saved", stale: true });
  });

  it("returns nothing, as before, when ChEMBL fails and there is no copy", async () => {
    const out = await fetchChemblTarget("PTGS2", {
      ...FAST,
      cache: memoryCache(),
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as never,
    });
    expect(out).toBeNull();
  });

  it("does not write an empty answer over a real copy", async () => {
    // An empty reply means ChEMBL has nothing for this, and writing it down
    // would lose a good copy to a service having a bad moment.
    const cache = memoryCache();
    cache.entries.set("candidates:CHEMBL230:8:5", { savedAt: daysAgo(30), value: [{ chemblId: "KEEP" }] });
    const out = await fetchChemblCandidates("CHEMBL230", {
      ...FAST,
      cache,
      minPchembl: 8,
      limit: 5,
      fetchImpl: (async () => reply({ activities: [] })) as never,
    });
    expect(out).toEqual([]);
    expect(cache.writes).toEqual([]);
    expect(cache.entries.get("candidates:CHEMBL230:8:5")?.value).toEqual([{ chemblId: "KEEP" }]);
  });

  it("keys a copy by what was asked, so a different request never reads another's", async () => {
    const cache = memoryCache();
    const rows = { activities: [activity("CHEMBL1", "C", 9)] };
    await fetchChemblCandidates("CHEMBL230", { ...FAST, cache, minPchembl: 8, limit: 5, fetchImpl: (async () => reply(rows)) as never });
    await fetchChemblCandidates("CHEMBL230", { ...FAST, cache, minPchembl: 9, limit: 5, fetchImpl: (async () => reply(rows)) as never });
    expect(cache.writes).toEqual(["candidates:CHEMBL230:8:5", "candidates:CHEMBL230:9:5"]);
  });
});

describe("the potency range", () => {
  const rowsFor = (low: number) => ({
    activities: [activity(`M${low}a`, `C${low}`, low + 0.5), activity(`M${low}b`, `CC${low}`, low + 1)],
  });
  const bandOf = (url: string) => Number(/pchembl_value__gte=(\d+)/.exec(url)?.[1]);

  it("asks for the three bands at the same time, not one after another", async () => {
    let inFlight = 0;
    let peak = 0;
    const fetchImpl = async (url: string) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return reply(rowsFor(bandOf(url)));
    };
    await fetchChemblPotencySpread("CHEMBL230", { ...FAST, fetchImpl: fetchImpl as never });
    // Run in turn a slow day made them cost the sum: 56, 56 and 114 seconds.
    expect(peak).toBe(3);
  });

  it("still returns them in band order, de-duplicated, whichever answers first", async () => {
    const delays: Record<number, number> = { 4: 30, 6: 5, 8: 15 };
    const fetchImpl = async (url: string) => {
      const band = bandOf(url);
      await new Promise((resolve) => setTimeout(resolve, delays[band] ?? 0));
      // The same molecule appears in two bands; the first band's copy wins.
      const rows = rowsFor(band);
      if (band === 6) rows.activities.push(activity("DUP", "C4", 6.2));
      return reply(rows);
    };
    const out = await fetchChemblPotencySpread("CHEMBL230", { ...FAST, fetchImpl: fetchImpl as never });
    expect(out.map((m) => m.smiles)).toEqual(["C4", "CC4", "C6", "CC6", "C8", "CC8"]);
    expect(out.find((m) => m.smiles === "C4")?.pchembl).toBe(4.5);
  });

  it("is all or nothing: a missing band would lean the sample toward one end", async () => {
    const fetchImpl = async (url: string) => {
      if (bandOf(url) === 4) throw new TypeError("fetch failed");
      return reply(rowsFor(bandOf(url)));
    };
    const failures: SourceFailure[] = [];
    const out = await fetchChemblPotencySpread("CHEMBL230", {
      ...FAST,
      onFailure: (f) => failures.push(f),
      fetchImpl: fetchImpl as never,
    });
    expect(out).toEqual([]);
    expect(failures.length).toBeGreaterThan(0);
  });

  it("uses a saved copy when a band is missing and one exists", async () => {
    const cache = memoryCache();
    const saved = [{ smiles: "C", pchembl: 7 }];
    cache.entries.set("spread:CHEMBL230:150", { savedAt: daysAgo(12), value: saved });
    const fetchImpl = async (url: string) => {
      if (bandOf(url) === 8) throw new TypeError("fetch failed");
      return reply(rowsFor(bandOf(url)));
    };
    expect(await fetchChemblPotencySpread("CHEMBL230", { ...FAST, cache, fetchImpl: fetchImpl as never })).toEqual(saved);
  });
});

describe("the file cache", () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "forge-chembl-cache-"));

  it("round-trips a value and stamps when it was saved", () => {
    const cache = createFileCache(dir());
    cache.write("k", { a: [1, 2, 3] });
    const back = cache.read<{ a: number[] }>("k");
    expect(back?.value).toEqual({ a: [1, 2, 3] });
    expect(Date.now() - Date.parse(back!.savedAt)).toBeLessThan(5_000);
  });

  it("reads a miss as a miss", () => {
    expect(createFileCache(dir()).read("never-written")).toBeNull();
  });

  it("treats a damaged file as a miss rather than throwing", () => {
    const where = dir();
    const cache = createFileCache(where);
    cache.write("k", 1);
    for (const file of fs.readdirSync(where)) fs.writeFileSync(path.join(where, file), "{ not json");
    expect(cache.read("k")).toBeNull();
  });

  it("never lets a key choose where the file goes", () => {
    // A gene symbol comes out of a report. A name made from it directly would
    // be a path somebody else wrote.
    const where = dir();
    createFileCache(where).write("../../escape", { x: 1 });
    expect(fs.readdirSync(where).every((f) => /^[0-9a-f]{40}\.json$/.test(f))).toBe(true);
    expect(fs.existsSync(path.join(where, "..", "..", "escape"))).toBe(false);
  });

  it("does not hand one key another's value", () => {
    const where = dir();
    const cache = createFileCache(where);
    cache.write("a", "first");
    // Plant a's file under b's name, as a hash collision would.
    const [file] = fs.readdirSync(where);
    cache.write("b", "second");
    const bFile = fs.readdirSync(where).find((f) => f !== file)!;
    fs.copyFileSync(path.join(where, file!), path.join(where, bFile));
    expect(cache.read("b")).toBeNull();
  });

  it("does not throw when it cannot write", () => {
    const blocker = path.join(dir(), "file-not-a-directory");
    fs.writeFileSync(blocker, "x");
    expect(() => createFileCache(path.join(blocker, "inside")).write("k", 1)).not.toThrow();
  });

  it("calls a copy fresh for just under a week and stale after", () => {
    const now = Date.now();
    expect(isFresh({ savedAt: new Date(now - SAVED_COPY_FRESH_MS + 60_000).toISOString() }, now)).toBe(true);
    expect(isFresh({ savedAt: new Date(now - SAVED_COPY_FRESH_MS - 60_000).toISOString() }, now)).toBe(false);
    expect(isFresh({ savedAt: "not a date" }, now)).toBe(false);
    // A clock set wrong cannot make a copy fresh forever.
    expect(isFresh({ savedAt: new Date(now + 86_400_000).toISOString() }, now)).toBe(false);
  });
});

describe("asking whether a built molecule is already known", () => {
  const known = { molecules: [{ molecule_chembl_id: "CHEMBL499347", max_phase: null }] };

  it("tries again once after a failure that might pass", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) throw new TypeError("fetch failed");
      return reply(known);
    };
    const out = await fetchChemblByStructure("C", { ...FAST, fetchImpl: fetchImpl as never });
    expect(out?.chemblId).toBe("CHEMBL499347");
    expect(calls).toBe(2);
  });

  it("reports a failure, so the caller can tell it from 'no record'", async () => {
    const failures: SourceFailure[] = [];
    const out = await fetchChemblByStructure("C", {
      ...FAST,
      onFailure: (f) => failures.push(f),
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as never,
    });
    expect(out).toBeNull();
    expect(failures.length).toBeGreaterThan(0);
  });

  it("reports nothing when ChEMBL answered and simply had no record", async () => {
    const failures: SourceFailure[] = [];
    const out = await fetchChemblByStructure("C", {
      ...FAST,
      onFailure: (f) => failures.push(f),
      fetchImpl: (async () => reply({ molecules: [] })) as never,
    });
    expect(out).toBeNull();
    // The whole distinction: the same null, but nothing went wrong.
    expect(failures).toEqual([]);
  });
});
