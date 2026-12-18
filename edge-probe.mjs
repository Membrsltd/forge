import Database from "better-sqlite3";
import { pathToFileURL } from "node:url";
const db = new Database(String.raw`C:\Users\rahul\AppData\Roaming\Forge\forge.db`, { readonly: true });
const nt = JSON.parse(db.prepare("SELECT data_json FROM analysis_reports ORDER BY rowid DESC LIMIT 1").get().data_json).numericalTests;
const ms = await import(pathToFileURL("C:/Users/rahul/forge-preview/apps/desktop-main/dist/simlab/model-search.js").href);
const model = { title: nt.title, inputs: nt.inputs, outputs: nt.outputs,
  requirements: nt.requirements.map(r => ({ label: r.label, output: r.output, op: r.op, target: r.target, unit: r.unit })) };
const onset = model.requirements[0];

// Hold all three onset contributors at the very floor of their stated ranges.
const floor = ["disintegration_time_min","gastric_emptying_delay_min","absorption_lag_to_relief_min"]
  .map(n => { const i = model.inputs.find(x => x.name === n);
    return { input: n, label: i.label, unit: i.unit, from: {low:i.low,likely:i.likely,high:i.high},
             to: { low: i.low, likely: i.low, high: i.low } }; });
const best = ms.measureProposal(model, { change: "floor", why: "", commitments: floor }, 8000);
console.log("ABSOLUTE FLOOR of every contributor (the best the model allows):");
for (const m of best.measurements) console.log(`   ${m.name}: ${m.value.toFixed(2)} ${m.unit}`);
console.log(`   target: onset <= ${onset.target} min`);
console.log(`   all-pass: ${best.allPassRate.toFixed(1)}%`);
