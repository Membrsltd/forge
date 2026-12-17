/**
 * Merges every suite's results into one JSON document, prints it, and writes
 * it to FORGE_BENCH_OUT (default: apps/desktop-main/.bench/results.json).
 */
const { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } = require("node:fs");
const { cpus, totalmem, platform, release, arch } = require("node:os");
const { join, resolve, dirname } = require("node:path");

module.exports = async () => {
  const dir = process.env.FORGE_BENCH_DIR;
  if (!dir) return;
  const results = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
    results.push(...JSON.parse(readFileSync(join(dir, file), "utf8")));
  }
  rmSync(dir, { recursive: true, force: true });
  const cpu = cpus();
  const report = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: `${platform()} ${release()} ${arch()}`,
    cpu: `${cpu[0] ? cpu[0].model.trim() : "unknown"} x${cpu.length}`,
    memoryGiB: Math.round(totalmem() / 2 ** 30),
    method: "median of N timed runs after W untimed warm-up runs (performance.now), Jest --runInBand",
    results,
  };
  const out = resolve(process.env.FORGE_BENCH_OUT || join(__dirname, "..", "..", ".bench", "results.json"));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  // One line per benchmark keeps the tail of the log readable.
  const summary = {
    ...report,
    results: results.map((r) => ({ name: `${r.suite}/${r.name}`, runs: r.runs, medianMs: r.medianMs, p90Ms: r.p90Ms })),
  };
  const lines = JSON.stringify(summary, null, 2).replace(/\{\n\s+("name"[^}]*?)\n\s+\}/g, (_m, body) => `{ ${body.replace(/\n\s+/g, " ")} }`);
  process.stdout.write(`\nFORGE BENCH RESULTS (full JSON: ${out})\n${lines}\n`);
};
