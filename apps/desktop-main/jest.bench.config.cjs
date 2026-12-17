/**
 * Benchmark config. Kept separate from jest.config.cjs so `npm test` never
 * picks up a benchmark: that config only matches src/__tests__/**\/*.test.ts,
 * and this one only matches src/__bench__/**\/*.bench.ts.
 *
 *   npm --workspace apps/desktop-main run bench
 *   BENCH_RUNS=31 BENCH_WARMUP=5 npm --workspace apps/desktop-main run bench
 */
const base = require("./jest.config.cjs");

module.exports = {
  ...base,
  testMatch: ["<rootDir>/src/__bench__/**/*.bench.ts"],
  globalSetup: "<rootDir>/src/__bench__/global-setup.cjs",
  globalTeardown: "<rootDir>/src/__bench__/global-teardown.cjs",
  testTimeout: 600000,
};
