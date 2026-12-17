/**
 * Creates a fresh directory for this run's per-suite results. Set on
 * process.env before Jest starts its workers, so every worker inherits it.
 */
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

module.exports = async () => {
  process.env.FORGE_BENCH_DIR = mkdtempSync(join(tmpdir(), "forge-bench-"));
};
