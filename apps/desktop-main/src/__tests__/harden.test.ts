import { describeHarden, intervalsOverlap, runHarden } from "../labs/harden.js";
import { runStressMix } from "../labs/stress-mix.js";
import type { StressMixReport } from "../labs/stress-mix.js";
import type { VariationLabs } from "../labs/variation.js";

/*
 * The hardening pass: one lever at a time against a worst-case corner that
 * broke, kept only on evidence.
 *
 * Every lab here is a fake, so no network, no Python and no real solver runs.
 * The beam arithmetic is the same as the real lab's: I = b*h^3/12,
 * sigma = (w*L^2/8)*(h/2)/I, SF = yield/sigma.
 */

const beamVerdict = (sf: number): string => (sf >= 2 ? "safe" : sf >= 1.3 ? "marginal" : "fails");

/** A beam lab that reports a real safety factor from the inputs it is given. */
const beamLabs = (calls: { height: number; sf: number }[] = []): VariationLabs =>
  ({
    runBeamBending: jest.fn(async (input: Record<string, unknown>) => {
      const beam = (input.beam ?? input) as Record<string, number>;
      const h = Number(beam.height_m);
      const b = Number(beam.width_m);
      const L = Number(beam.span_m);
      const w = Number(beam.load_N_per_m);
      const yieldMpa = Number(beam.yield_mpa ?? 250);
      const I = (b * h ** 3) / 12;
      const sigma = ((w * L ** 2) / 8) * (h / 2) / I / 1e6;
      const sf = yieldMpa / sigma;
      calls.push({ height: h, sf });
      return {
        summary: `SF ${sf.toFixed(2)}`,
        // The field the real verdict reader reads.
        safety_verdict: beamVerdict(sf),
        figures: [{ label: "safety factor", value: sf, unit: "", verdict: beamVerdict(sf) }],
      };
    }),
  }) as unknown as VariationLabs;

const candidate = { id: "c1", title: "Shelf bracket", domain: "engineering" as const };

/*
 * The margins for the same design, as the chain hands them over.
 *
 * runHarden is never called without one: the survival chain measures the
 * margins, runs the stress mix on them, and passes both in. Leaving it out
 * here would make runStressMix sweep again and test a path the app never
 * takes.
 */
const margin = {
  candidateId: candidate.id,
  candidateTitle: candidate.title,
  domain: "engineering" as const,
  attempted: true,
  stoppedBecause: "complete" as const,
  combined: [],
  margins: [
    {
      axis: "beam-load",
      label: "load",
      subsystem: "beam",
      variable: "beam.load_N_per_m",
      direction: "up" as const,
      basis: "measured flip factor",
      nominalVerdict: "safe",
      nominalValue: 4000,
      flipFactor: 1.5,
      flipValue: 6000,
      flipVerdict: "fails",
      labCalls: 9,
    },
  ],
};

/** A beam whose corner breaks: thin section, long span. */
const inputs = {
  beam: { height_m: 0.08, width_m: 0.05, span_m: 3, load_N_per_m: 4000, yield_mpa: 250 },
};

/** A stress mix whose beam corner broke, as runStressMix would report it. */
const brokenMix = (overrides: Partial<StressMixReport["subsystems"][number]> = {}): StressMixReport => ({
  candidateId: candidate.id,
  candidateTitle: candidate.title,
  attempted: true,
  stoppedBecause: "complete",
  subsystems: [
    {
      subsystem: "beam",
      label: "beam",
      nominalVerdict: "safe",
      axes: [
        {
          axis: "beam-load",
          label: "load",
          variable: "beam.load_N_per_m",
          direction: "up",
          minFactor: 1,
          maxFactor: 4,
          worstFactor: 1.5,
          basis: "measured flip factor",
        },
      ],
      corner: { factors: { "beam-load": 1.5 }, verdict: "fails", held: false },
      sample: {
        seed: 1,
        trials: 10,
        held: 2,
        broke: 8,
        share: 0.2,
        wilsonLow: 0.057,
        wilsonHigh: 0.51,
        label: "share of sampled combinations within these ranges",
      },
      labCalls: 11,
      ...overrides,
    },
  ],
});

describe("hardening a design whose worst-case corner broke", () => {
  it("keeps a lever when the corner flips from breaking to holding", async () => {
    const report = await runHarden({
      candidate,
      inputs,
      stressMix: brokenMix(),
      margin,
      labs: beamLabs(),
      trials: 8,
    });

    expect(report.attempted).toBe(true);
    expect(report.stoppedBecause).toBe("complete");
    const beam = report.subsystems[0];
    expect(beam?.subsystem).toBe("beam");
    expect(beam?.kept).toBeDefined();

    /*
     * The decision must come from the corner the lab judged, not from the
     * share: a flipped corner is a verdict, and that is what the reason says.
     */
    expect(beam?.kept?.corner.held).toBe(true);
    expect(beam?.kept?.reason).toContain("holds after the change");
    expect(beam?.afterCorner?.held).toBe(true);

    // And the lever is named with the field it moved, before and after.
    expect(beam?.kept?.variable).toBe("beam.height_m");
    expect(beam?.kept?.from).toBeCloseTo(0.08, 6);
    expect(Number(beam?.kept?.to)).toBeGreaterThan(0.08);
  });

  it("stops at the first lever shown to help, rather than ranking them", async () => {
    const report = await runHarden({
      candidate,
      inputs,
      stressMix: brokenMix(),
      margin,
      labs: beamLabs(),
      trials: 8,
    });

    const beam = report.subsystems[0];
    const kept = beam?.attempts.filter((attempt) => attempt.verdict === "kept") ?? [];
    expect(kept).toHaveLength(1);
    // The kept one is the last attempt made: nothing is tried after it.
    expect(beam?.attempts[beam.attempts.length - 1]?.verdict).toBe("kept");
  });

  it("rejects a change whose intervals overlap, and says it is not shown to help", async () => {
    /*
     * A lab that answers from the load alone, so the section levers move
     * nothing it looks at. The corner still breaks and the paired sample lands
     * in exactly the same place, so no lever can be shown to help.
     *
     * The before state is measured by the same lab rather than hand-written,
     * because a hand-written "before" can disagree with what the lab would
     * actually have said, and then the comparison is between a real number and
     * an invented one.
     */
    const loadOnly = {
      runBeamBending: jest.fn(async (input: Record<string, unknown>) => {
        const sf = 8000 / Number(input.load_N_per_m);
        return {
          summary: `SF ${sf.toFixed(2)}`,
          safety_verdict: beamVerdict(sf),
          figures: [{ label: "safety factor", value: sf, unit: "", verdict: beamVerdict(sf) }],
        };
      }),
    } as unknown as VariationLabs;

    const before = await runStressMix({ candidate, inputs, labs: loadOnly, margin, trials: 8 });
    const beforeEntry = before.subsystems.find((entry) => entry.subsystem === "beam");
    // The premise: the corner really does break before anything is tried.
    expect(beforeEntry?.corner?.held).toBe(false);
    expect(beforeEntry?.corner?.error).toBeUndefined();

    const report = await runHarden({
      candidate,
      inputs,
      stressMix: before,
      margin,
      labs: loadOnly,
      trials: 8,
    });

    const beam = report.subsystems[0];
    expect(beam?.kept).toBeUndefined();
    expect(beam?.afterCorner).toBeUndefined();
    expect(beam?.attempts.length).toBeGreaterThan(0);
    for (const attempt of beam?.attempts ?? []) {
      expect(attempt.verdict).not.toBe("kept");
    }
    const overlapping = beam?.attempts.filter((attempt) => attempt.intervalsOverlap === true) ?? [];
    expect(overlapping.length).toBeGreaterThan(0);
    expect(overlapping[0]?.reason).toContain("not shown to help");

    // And the summary refuses to call an unfixed corner a pass.
    expect(describeHarden(report)).toContain("still breaks is not a pass");
  });

  it("does not call a corner fixed when the lab's verdict never changed", async () => {
    /*
     * The trap this guards: stress-mix reports `held` as "no worse than the
     * design as proposed". On a design whose nominal verdict is already
     * failing, an untouched corner comes back held: true with the same failing
     * verdict. Reporting that as a fix would be the plainest possible fiction
     * -- the corner is exactly as bad as it was.
     */
    const alwaysFails = {
      runBeamBending: jest.fn(async () => ({
        summary: "SF 1.00",
        safety_verdict: "fails",
        figures: [{ label: "safety factor", value: 1, unit: "", verdict: "fails" }],
      })),
    } as unknown as VariationLabs;

    const before = await runStressMix({ candidate, inputs, labs: alwaysFails, margin, trials: 6 });
    const beforeCorner = before.subsystems.find((entry) => entry.subsystem === "beam")?.corner;
    // Nominal fails too, so the corner reads as "held" with a failing verdict.
    expect(beforeCorner?.verdict).toBe("fails");

    const report = await runHarden({
      candidate,
      inputs,
      // Force the pass to run by handing it a corner that broke.
      stressMix: {
        ...before,
        subsystems: before.subsystems.map((entry) =>
          entry.subsystem === "beam" && entry.corner
            ? { ...entry, corner: { ...entry.corner, held: false } }
            : entry
        ),
      },
      margin,
      labs: alwaysFails,
      trials: 6,
    });

    const kept = report.subsystems[0]?.attempts.filter((attempt) => attempt.verdict === "kept") ?? [];
    expect(kept).toHaveLength(0);
    expect(report.subsystems[0]?.kept).toBeUndefined();
  });

  it("does not run at all when no measured corner broke", async () => {
    const held = brokenMix({
      corner: { factors: { "beam-load": 1.5 }, verdict: "safe", held: true },
    });
    const report = await runHarden({ candidate, inputs, stressMix: held, labs: beamLabs() });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("nothing-to-harden");
    expect(report.subsystems).toEqual([]);
    expect(describeHarden(report)).toContain("not needed");
  });

  it("treats a corner the lab refused as not broken, rather than as a problem to fix", async () => {
    /*
     * A missing tool is not a weak design. Hardening a corner that nobody
     * measured would invent the problem it then claims to solve.
     */
    const refused = brokenMix({
      corner: { factors: { "beam-load": 1.5 }, verdict: "not-run", held: false, error: "solver not installed" },
    });
    const report = await runHarden({ candidate, inputs, stressMix: refused, labs: beamLabs() });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("nothing-to-harden");
  });

  it("says which domain has no lever rather than reporting a failed attempt", async () => {
    /*
     * A molecule has nothing this software can move. The subsystem has to be
     * a drug's own, not a beam's: the lever table is keyed by subsystem first,
     * so a "beam" part of a drug candidate would be handed beam levers.
     */
    const drugMix = brokenMix({ subsystem: "compound", label: "compound" });
    const report = await runHarden({
      candidate: { id: "d1", title: "A molecule", domain: "drug" },
      inputs: { compound: { smiles: "CCO" } },
      stressMix: drugMix,
      labs: beamLabs(),
    });

    expect(report.attempted).toBe(true);
    expect(report.stoppedBecause).toBe("no-lever");
    expect(report.noLever?.why).toContain("molecule");
    expect(report.subsystems).toEqual([]);
    expect(describeHarden(report)).toContain("nothing to try");
  });

  it("stops on the budget and names what it never reached", async () => {
    let clock = 0;
    const report = await runHarden({
      candidate,
      inputs,
      stressMix: brokenMix(),
      margin,
      labs: beamLabs(),
      trials: 8,
      budgetMs: 1,
      now: () => {
        clock += 1000;
        return clock;
      },
    });

    expect(report.stoppedBecause).toBe("budget");
    expect(report.notReached?.length).toBeGreaterThan(0);
    expect(report.subsystems.some((entry) => entry.kept)).toBe(false);
  });

  it("stops when the run is cancelled and says so", async () => {
    const controller = new AbortController();
    controller.abort();
    const report = await runHarden({
      candidate,
      inputs,
      stressMix: brokenMix(),
      margin,
      labs: beamLabs(),
      signal: controller.signal,
    });

    expect(report.stoppedBecause).toBe("cancelled");
    expect(report.notReached?.length).toBeGreaterThan(0);
  });

  it("records a lever that does not apply as not-run, not as a rejection", async () => {
    const loadOnly = {
      runBeamBending: jest.fn(async (input: Record<string, unknown>) => {
        const sf = 8000 / Number(input.load_N_per_m);
        return {
          summary: `SF ${sf.toFixed(2)}`,
          safety_verdict: beamVerdict(sf),
          figures: [{ label: "safety factor", value: sf, unit: "", verdict: beamVerdict(sf) }],
        };
      }),
    } as unknown as VariationLabs;
    /*
     * "Rejected" means tried and found wanting. A lever whose field is absent
     * was never tried, and conflating the two would overstate what was tested.
     */
    const report = await runHarden({
      candidate,
      // No span to shorten, so the shorter-span lever cannot apply.
      inputs: { beam: { height_m: 0.08, width_m: 0.05, load_N_per_m: 4000, yield_mpa: 250 } },
      stressMix: brokenMix(),
      margin,
      labs: loadOnly,
      trials: 4,
    });

    const notRun = report.subsystems[0]?.attempts.filter((attempt) => attempt.verdict === "not-run") ?? [];
    expect(notRun.length).toBeGreaterThan(0);
    expect(notRun[0]?.reason).toContain("not in this proposal");
  });

  it("samples the changed design at the same combinations as the original", async () => {
    /*
     * A paired comparison: the seed comes from the candidate id, so both sides
     * are drawn at the same points. Different draws either side would mean a
     * share that moved because the dice moved.
     */
    const report = await runHarden({
      candidate,
      inputs,
      stressMix: brokenMix(),
      margin,
      labs: beamLabs(),
      trials: 8,
    });

    const judged = report.subsystems[0]?.attempts.filter((attempt) => attempt.sample) ?? [];
    expect(judged.length).toBeGreaterThan(0);
    /*
     * Every pass draws from the same seed, derived from the candidate id, and
     * the seed is a real number rather than an absent field.
     */
    const seeds = new Set(judged.map((attempt) => attempt.sample?.seed));
    expect(seeds.size).toBe(1);
    expect([...seeds][0]).toEqual(expect.any(Number));

    // Which is also the seed a direct run of the stress mix uses.
    const direct = await runStressMix({ candidate, inputs, labs: beamLabs(), margin, trials: 8 });
    expect([...seeds][0]).toBe(direct.subsystems.find((e) => e.subsystem === "beam")?.sample?.seed);
  });
});

describe("the overlap rule itself", () => {
  it("calls touching intervals overlapping", () => {
    expect(intervalsOverlap({ wilsonLow: 0.1, wilsonHigh: 0.5 }, { wilsonLow: 0.5, wilsonHigh: 0.9 })).toBe(true);
  });

  it("calls separated intervals separated", () => {
    expect(intervalsOverlap({ wilsonLow: 0.1, wilsonHigh: 0.4 }, { wilsonLow: 0.5, wilsonHigh: 0.9 })).toBe(false);
  });

  it("agrees with the renderer's copy of the same rule", () => {
    /*
     * The app explains this decision to the reader, so its rule and this one
     * have to be the same rule. Both are `before.low <= after.high &&
     * after.low <= before.high`.
     */
    const pairs: [number, number, number, number][] = [
      [0.1, 0.5, 0.5, 0.9],
      [0.1, 0.4, 0.5, 0.9],
      [0.2, 0.8, 0.3, 0.4],
      [0.0, 1.0, 0.0, 1.0],
    ];
    for (const [bl, bh, al, ah] of pairs) {
      const mine = intervalsOverlap({ wilsonLow: bl, wilsonHigh: bh }, { wilsonLow: al, wilsonHigh: ah });
      const renderers = bl <= ah && al <= bh;
      expect(mine).toBe(renderers);
    }
  });
});
