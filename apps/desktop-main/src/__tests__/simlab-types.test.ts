/**
 * Type-level checks for simlab-types.ts. The real assertions are the
 * @ts-expect-error lines: `npm run typecheck` fails if any of them stops
 * being an error, which is what proves a fabricated number cannot typecheck.
 */
import type { SimLabChannel, SimLabMeasurement } from "../simlab-types.js";

const measured: SimLabMeasurement = {
  measured: true,
  name: "peak temperature",
  value: 412.5,
  unit: "K",
  provenance: "physics lab, run 3",
};

const notMeasured: SimLabMeasurement = {
  measured: false,
  name: "yield stress",
  notMeasured: "not measured: materials lab not installed",
};

// A number alongside a not-measured reason: the fabricated value.
// @ts-expect-error an unmeasured quantity cannot carry a value
const fabricated: SimLabMeasurement = { measured: false, name: "yield stress", notMeasured: "not measured: materials lab not installed", value: 250 };

// @ts-expect-error a measured value needs a unit and provenance
const unsourced: SimLabMeasurement = { measured: true, name: "yield stress", value: 250 };

// @ts-expect-error a measured value cannot also be not measured
const bothAtOnce: SimLabMeasurement = { measured: true, name: "yield stress", value: 250, unit: "MPa", provenance: "materials lab, run 1", notMeasured: "not measured: guessed" };

// @ts-expect-error the reason must use the "not measured: <reason>" form
const badReason: SimLabMeasurement = { measured: false, name: "yield stress", notMeasured: "unknown" };

// @ts-expect-error only the seven simlab channels exist
const badChannel: SimLabChannel = "simlab:delete";

describe("simlab-types", () => {
  it("accepts a measured value and a not-measured reason", () => {
    expect(measured.measured).toBe(true);
    expect(notMeasured.measured).toBe(false);
    expect([fabricated, unsourced, bothAtOnce, badReason, badChannel]).toHaveLength(5);
  });
});
