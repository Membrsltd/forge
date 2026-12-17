#!/usr/bin/env node
/**
 * The analysis smoke test, under its older name. Same as
 *
 *   node scripts/smoke-launch.mjs --analysis [--timeout=SECONDS]
 *
 * which is where the harness and the analysis flow live (with the flow in
 * scripts/lib/smoke-analysis-flow.mjs); this only checks the arguments and
 * hands over, passing the exit code back.
 */
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseAnalysisArgs } from "./lib/smoke-analysis-core.mjs";

const argv = process.argv.slice(2);
try {
  parseAnalysisArgs(argv);
} catch (error) {
  console.error(`smoke-analysis: ${error.message}`);
  process.exit(2);
}
const launch = path.join(path.dirname(fileURLToPath(import.meta.url)), "smoke-launch.mjs");
const child = spawn(process.execPath, [launch, "--analysis", ...argv], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? 128 + (os.constants.signals[signal] ?? 1)));
