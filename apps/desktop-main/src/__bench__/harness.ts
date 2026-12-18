/**
 * Timing harness for the benchmark suites in this folder.
 *
 * Each `bench()` runs its function `warmup` times untimed, then `runs` times
 * timed with `performance.now()`, and records the median (plus min, max, mean
 * and p90 for context). The median is the number to compare: it is not moved
 * by one slow run from a GC pause or a scheduler hiccup.
 *
 * Results are written as JSON, one file per suite, into the directory the
 * global setup created; the global teardown merges them and prints one JSON
 * document. Nothing here runs under `npm test`: the normal Jest config only
 * matches `src/__tests__/**\/*.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

export type BenchResult = {
  suite: string;
  name: string;
  runs: number;
  warmup: number;
  medianMs: number;
  minMs: number;
  maxMs: number;
  meanMs: number;
  p90Ms: number;
  /** What the benchmark measured, so a number is never read without its workload. */
  meta?: Record<string, unknown>;
};

const envInt = (name: string, fallback: number): number => {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : fallback;
};

export const DEFAULT_RUNS = envInt("BENCH_RUNS", 15);
export const DEFAULT_WARMUP = envInt("BENCH_WARMUP", 3);

const round3 = (value: number) => Math.round(value * 1000) / 1000;

export const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const percentile = (values: number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
};

export const createSuite = (suite: string) => {
  const results: BenchResult[] = [];

  /**
   * Time `fn`. `check` is called on the value of the first timed run so a
   * benchmark fails loudly if the workload silently shrank (an early return,
   * a stub that stopped being called) instead of reporting a fast number for
   * work that was never done.
   */
  const bench = async <T>(
    name: string,
    fn: () => T | Promise<T>,
    options: { runs?: number; warmup?: number; meta?: Record<string, unknown>; check?: (value: T) => void } = {}
  ): Promise<BenchResult> => {
    const runs = Math.max(1, options.runs ?? DEFAULT_RUNS);
    const warmup = Math.max(0, options.warmup ?? DEFAULT_WARMUP);
    for (let i = 0; i < warmup; i += 1) await fn();
    const samples: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      const start = performance.now();
      const value = await fn();
      samples.push(performance.now() - start);
      if (i === 0 && options.check) options.check(value);
    }
    const result: BenchResult = {
      suite,
      name,
      runs,
      warmup,
      medianMs: round3(median(samples)),
      minMs: round3(Math.min(...samples)),
      maxMs: round3(Math.max(...samples)),
      meanMs: round3(samples.reduce((sum, value) => sum + value, 0) / samples.length),
      p90Ms: round3(percentile(samples, 90)),
      ...(options.meta ? { meta: options.meta } : {}),
    };
    results.push(result);
    return result;
  };

  /** Write this suite's results for the global teardown to merge. */
  const flush = () => {
    const dir = process.env.FORGE_BENCH_DIR;
    if (!dir) {
      // Run outside the bench config (for example a single file by hand): print instead.
      process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
      return;
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${suite}.json`), JSON.stringify(results, null, 2));
  };

  return { bench, flush, results };
};
