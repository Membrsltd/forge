import Database from "better-sqlite3";
import { pathToFileURL } from "node:url";
const db = new Database(String.raw`C:\Users\rahul\AppData\Roaming\Forge\forge.db`, { readonly: true });
const p = JSON.parse(db.prepare("SELECT data_json FROM analysis_reports ORDER BY rowid DESC LIMIT 1").get().data_json);
const nt = p.numericalTests;
const base = "C:/Users/rahul/forge-preview/apps/desktop-main/dist/";
const ms = await import(pathToFileURL(base + "simlab/model-search.js").href);

const model = { title: nt.title, inputs: nt.inputs, outputs: nt.outputs,
  requirements: nt.requirements.map(r => ({ label: r.label, output: r.output, op: r.op, target: r.target, unit: r.unit })) };

const b = ms.baseline(model);
console.log(`BASELINE  all-pass ${b.allPassRate.toFixed(1)}%`);
for (const r of b.requirements) console.log(`   ${r.label}: ${r.passRate.toFixed(1)}% pass, median ${r.median.toFixed(2)} ${r.unit}`);

const unmet = model.requirements.filter((r, i) => b.requirements[i].passRate < 100);
let best = { allPassRate: b.allPassRate, change: "(nothing)" };
let tried = 0;
for (const round of [0,1,2,3,4]) {
  for (const prop of ms.proposeCommitments(model, unmet, round)) {
    const m = ms.measureProposal(model, prop);
    tried++;
    if (m.allPassRate > best.allPassRate) best = { allPassRate: m.allPassRate, change: prop.change };
  }
}
console.log(`\nTRIED ${tried} combinations`);
console.log(`BEST  all-pass ${best.allPassRate.toFixed(1)}%  <-  ${best.change}`);
