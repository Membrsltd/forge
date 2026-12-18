import Database from "better-sqlite3";
import { pathToFileURL } from "node:url";
const db = new Database(String.raw`C:\Users\rahul\AppData\Roaming\Forge\forge.db`, { readonly: true });
const nt = JSON.parse(db.prepare("SELECT data_json FROM analysis_reports ORDER BY rowid DESC LIMIT 1").get().data_json).numericalTests;
const ms = await import(pathToFileURL("C:/Users/rahul/forge-preview/apps/desktop-main/dist/simlab/model-search.js").href);
const model = { title: nt.title, inputs: nt.inputs, outputs: nt.outputs,
  requirements: nt.requirements.map(r => ({ label: r.label, output: r.output, op: r.op, target: r.target, unit: r.unit })) };

// Best commitment found per requirement, then the union of them.
const perReq = [];
for (const req of model.requirements) {
  let best = null;
  for (const round of [0,1,2,3]) {
    for (const prop of ms.proposeCommitments(model, [req], round)) {
      const m = ms.measureProposal(model, prop);
      const r = m.measurements.find(x => x.name === req.label);
      const passed = req.op === "<=" ? r.value <= req.target : r.value >= req.target;
      if (passed && (!best || prop.commitments.length < best.commitments.length)) best = prop;
    }
  }
  perReq.push({ req: req.label, best });
  console.log(`${req.label}: ${best ? best.commitments.length + " commitment(s)" : "no way found"}`);
}
const union = perReq.flatMap(x => x.best?.commitments ?? []);
if (union.length) {
  const m = ms.measureProposal(model, { change: "combined", why: "", commitments: union });
  console.log(`\nCOMBINED (${union.length} commitments): all-pass ${m.allPassRate.toFixed(1)}%`);
  for (const x of m.measurements) console.log(`   ${x.name}: median ${x.value.toFixed(2)} ${x.unit}`);
}
