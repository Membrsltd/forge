import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Measured docking reliability, per receptor.
 *
 * The README called the docking ranking "indicative rather than established"
 * on the strength of three ligands against one target. That is an honest
 * disclaimer and a useless one: it tells a reader to discount the output
 * without saying by how much.
 *
 * Measured instead, against ChEMBL binding assays — one median value per
 * molecule, stratified across the whole potency range so the correlation is
 * not computed on actives alone — and docked with Vina at exhaustiveness 8:
 *
 *   MAO-B    rho +0.662   p 0.00032   n 25    reliable
 *   AChE     rho +0.327   p 0.14      n 22    weak, not significant
 *   COX-2    rho +0.303   p 0.10      n 30    weak, not significant
 *   EGFR     rho -0.253   p 0.18      n 30    ranks backwards
 *
 * The spread is the finding. A single blanket caveat about docking would be
 * useless exactly where it matters: MAO-B gives a usable shortlist and EGFR
 * gives a misleading one, and the structures say why. MAO-B is a small,
 * enclosed, largely rigid hydrophobic cavity, which is what this method
 * handles best. EGFR is bundled as 1M17, one active conformation, while much
 * of the measured inhibitor set is type-II or covalent.
 */
const receptor = (key: string) =>
  JSON.parse(
    readFileSync(resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "receptors", key, "site.json"), "utf8"),
  );

describe("measured docking reliability", () => {
  it("records a correlation, a sample size and a p-value for each measured receptor", () => {
    for (const key of ["cox2", "egfr", "ache", "maob", "sars_cov2_mpro"]) {
      const accuracy = receptor(key).ranking_accuracy;
      expect(accuracy).toBeDefined();
      expect(typeof accuracy.spearman_rho).toBe("number");
      expect(typeof accuracy.p_value).toBe("number");
      // A correlation without its sample size is not a measurement.
      expect(accuracy.ligands).toBeGreaterThanOrEqual(20);
      expect(accuracy.method).toMatch(/Spearman/);
      expect(accuracy.measured_against).toMatch(/ChEMBL/);
    }
  });

  it("keeps the figures that were actually measured", () => {
    // Pinned so a later edit cannot quietly improve them.
    expect(receptor("maob").ranking_accuracy.spearman_rho).toBeCloseTo(0.662, 3);
    expect(receptor("egfr").ranking_accuracy.spearman_rho).toBeCloseTo(-0.253, 3);
    expect(receptor("cox2").ranking_accuracy.spearman_rho).toBeCloseTo(0.303, 3);
    expect(receptor("ache").ranking_accuracy.spearman_rho).toBeCloseTo(0.327, 3);
    expect(receptor("sars_cov2_mpro").ranking_accuracy.spearman_rho).toBeCloseTo(0.365, 3);
  });

  it("warns plainly on the target that ranks backwards", () => {
    // A negative correlation is worse than no information, and the note has to
    // say so rather than leaving a reader to interpret a minus sign.
    const note = receptor("egfr").ranking_accuracy.note;
    expect(note).toMatch(/wrong way round|backwards/i);
    expect(note).toMatch(/Do not rank EGFR candidates on these scores/);
  });

  it("reaches the app through a typed, field-by-field mapping", () => {
    // snake_case arriving where camelCase was expected has silently written
    // nulls across this boundary before, so nothing is spread through it.
    const binding = readFileSync(resolve(__dirname, "..", "labs", "lab-runner.ts"), "utf8");
    expect(binding).toMatch(/rankingAccuracy/);
    expect(binding).toMatch(/spearmanRho: Number\(accuracy\.spearman_rho\)/);
    expect(binding).toMatch(/pValue: Number\(accuracy\.p_value\)/);
    const db = readFileSync(resolve(__dirname, "..", "db.ts"), "utf8");
    expect(db).toMatch(/DockRankingAccuracy/);
  });

  it("shows an unmeasured receptor as unmeasured, not as reassurance", () => {
    // All five bundled receptors are measured now, so this guards the path a
    // user-added or newly bundled receptor takes: "not measured" and
    // "measured and poor" are different claims and must not render alike.
    const view = readFileSync(
      resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "features", "projects", "ProjectResult.tsx"),
      "utf8",
    );
    expect(view).toMatch(/has not been measured/);
    expect(view).toMatch(/That is not the same as a good result/);
    expect(view).toMatch(/Ranking measured backwards for this target/);
  });

  it("records that a prediction of mine was refuted", () => {
    // I expected Mpro to rank badly because its potent inhibitors are covalent
    // and Vina models no covalent bond. It came third of five. The reason is
    // the set rather than the method, and the note says so instead of keeping
    // a tidy explanation that the data contradicts.
    const note = receptor("sars_cov2_mpro").ranking_accuracy.note;
    expect(note).toMatch(/prediction\s+was wrong|that prediction was wrong/);
    expect(note).toMatch(/pChEMBL 8\.5/);
    expect(note).toMatch(/says nothing about how the method would rank a covalent inhibitor/);
  });
});
