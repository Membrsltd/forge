import { auditPoint, summariseAudit } from "../simlab/self-audit.js";
import type { AuditPoint } from "../simlab/self-audit.js";

describe("the lab grading its own predictions", () => {
  describe("one prediction against one measurement", () => {
    it("converts the assay's nanomolar figure to the scale the model predicts on", () => {
      // 5.15 nM is pChEMBL 8.29: the real CHEMBL499347 measurement.
      const point = auditPoint("CHEMBL499347", 9.95, 5.15);
      expect(point?.measuredPchembl).toBeCloseTo(8.29, 2);
    });

    it("signs the error so that too optimistic is positive", () => {
      // The model said 9.95 where the world said 8.29: wrong by 1.66 log
      // units, a factor of 46, and wrong in the costly direction.
      const point = auditPoint("CHEMBL499347", 9.95, 5.15);
      expect(point?.errorLogUnits).toBeCloseTo(1.66, 2);
      expect(point!.errorLogUnits).toBeGreaterThan(0);
    });

    it("refuses a measurement that cannot be a concentration", () => {
      expect(auditPoint("X", 9, 0)).toBeNull();
      expect(auditPoint("X", 9, -1)).toBeNull();
      expect(auditPoint("X", Number.NaN, 5)).toBeNull();
    });
  });

  describe("what the audit says so far", () => {
    const point = (errorLogUnits: number): AuditPoint => ({
      chemblId: "CHEMBL1",
      predictedPchembl: 8 + errorLogUnits,
      measuredPchembl: 8,
      errorLogUnits,
    });

    it("says nothing has been graded when nothing has, rather than claiming accuracy", () => {
      const summary = summariseAudit([]);
      expect(summary.checked).toBe(0);
      expect(summary.medianErrorLogUnits).toBeNull();
      expect(summary.words).toContain("none of its predictions has been graded");
    });

    it("reports the median error as a fold on IC50", () => {
      const summary = summariseAudit([point(1), point(1), point(1)]);
      expect(summary.medianErrorLogUnits).toBeCloseTo(1, 5);
      expect(summary.medianFold).toBeCloseTo(10, 5);
      expect(summary.words).toContain("median factor of 10");
    });

    it("uses the median, so one badly placed molecule cannot set the figure", () => {
      // A mean would be dragged to 1.4 by the outlier alone.
      const summary = summariseAudit([point(0.2), point(0.3), point(4)]);
      expect(summary.medianErrorLogUnits).toBeCloseTo(0.3, 5);
    });

    it("counts errors either side of the measurement, not only the optimistic ones", () => {
      const summary = summariseAudit([point(1), point(-1), point(-1)]);
      expect(summary.tooOptimistic).toBe(1);
      expect(summary.medianErrorLogUnits).toBeCloseTo(1, 5);
    });

    it("names the optimistic direction only when it is the usual one", () => {
      expect(summariseAudit([point(1), point(1), point(-1)]).words).toContain("usually too potent");
      expect(summariseAudit([point(-1), point(-1), point(1)]).words).not.toContain("usually too potent");
    });
  });
});
