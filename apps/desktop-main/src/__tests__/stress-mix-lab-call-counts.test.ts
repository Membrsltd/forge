/**
 * How many lab calls the survival chain makes, and how many of them repeat an
 * input the same lab was already given.
 *
 * ENGINEERING_NOTES.md ("Pipeline and lab-runner") quotes these figures as the
 * case for and against memoising lab calls. They are pinned here so that the
 * notes cannot drift from the code, and so that any change to how often a lab
 * runs -- a memo that skips repeats, a stage that re-measures once more, a
 * sweep handed the wrong margin -- shows up as a failing count rather than as
 * a silent shift in where a budget runs out.
 *
 * Two shapes are pinned:
 *  - the stages composed by hand (variation, then redesign when something
 *    broke, then margin, then stress mix handed that margin), on three fixed
 *    designs: the figures the notes quote per scenario;
 *  - the real chain, reached through exploreCandidates at "fast" and "deep"
 *    depth with the bench's stub labs and model, primary and secondary domains
 *    together.
 */
jest.mock("../env.js", () => ({
  loadConfig: () => ({ useMockAgents: true }),
  saveConfig: jest.fn(),
  protectLocalSecret: (value?: string) => value,
  revealLocalSecret: (value?: string) => value,
}));

import type { LabResults } from "../db.js";
import { exploreCandidates } from "../analysis-agents.js";
import { runVariations, type VariationLabs } from "../labs/variation.js";
import { runRedesign } from "../labs/redesign.js";
import { runMargin } from "../labs/margin.js";
import { runStressMix } from "../labs/stress-mix.js";
import { explorerLabs, idea, stubClient, variationLabs } from "../__bench__/fixtures.js";

/** The bench's stub labs, with every call recorded as "lab input [options]". */
const countedLabs = (): { labs: VariationLabs; calls: string[] } => {
  const labs = variationLabs() as unknown as Record<string, (...args: unknown[]) => unknown>;
  const calls: string[] = [];
  for (const key of Object.keys(labs)) {
    const real = labs[key];
    labs[key] = (...args: unknown[]) => {
      const options = args[1] as { exhaustiveness?: number } | undefined;
      calls.push(`${key} ${JSON.stringify(args[0])}${options?.exhaustiveness ? ` ex${options.exhaustiveness}` : ""}`);
      return real(...args);
    };
  }
  return { labs: labs as unknown as VariationLabs, calls };
};

const tally = (calls: string[]) => {
  const distinct = new Set(calls).size;
  return { calls: calls.length, distinct, repeated: calls.length - distinct };
};

const BEAM = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 };
const COLUMN = { length_m: 3, width_m: 0.06, height_m: 0.06, youngs_modulus_Pa: 200e9, axial_load_kN: 80 };
const CONDUCTION = { thermal_conductivity_W_per_mK: 45, area_m2: 0.2, thickness_m: 0.01, delta_T_K: 20 };

const SCENARIOS: { name: string; domain: LabResults["domain"]; inputs: Record<string, unknown>; expected: ReturnType<typeof tally> }[] = [
  { name: "sound engineering design", domain: "engineering", inputs: { beam: BEAM, column: COLUMN, conduction: CONDUCTION }, expected: { calls: 95, distinct: 83, repeated: 12 } },
  { name: "engineering design with a weak beam", domain: "engineering", inputs: { beam: { ...BEAM, height_m: 0.06 }, column: COLUMN, conduction: CONDUCTION }, expected: { calls: 171, distinct: 149, repeated: 22 } },
  { name: "unit economics", domain: "business", inputs: { unitEconomics: { arpuPerMonth: 18, grossMarginPct: 72, churnPerMonth: 0.06, cac: 45 } }, expected: { calls: 62, distinct: 55, repeated: 7 } },
];

describe("lab calls in the survival stages, composed by hand", () => {
  it.each(SCENARIOS)("$name: $expected.calls calls, $expected.repeated of them repeats", async ({ domain, inputs, expected }) => {
    const candidate = { id: "r1c1", title: "t", domain };
    const { labs, calls } = countedLabs();
    const variation = await runVariations({ candidate, inputs, labs });
    // Every one of these scenarios breaks something, so redesign always runs.
    expect(variation.broke.length).toBeGreaterThan(0);
    let measuredInputs = inputs;
    const redesign = await runRedesign({ candidate, inputs, baseline: variation, labs });
    if (redesign.kept && redesign.revisedInputs) measuredInputs = redesign.revisedInputs;
    const margin = await runMargin({ candidate, inputs: measuredInputs, labs, budgetMs: Infinity });
    await runStressMix({ candidate, inputs: measuredInputs, labs, margin, budgetMs: Infinity });
    expect(tally(calls)).toEqual(expected);
  });
});

describe("lab calls in the real survival chain, through exploreCandidates", () => {
  it.each([
    /*
     * Re-pinned. These were measured on a tree that stopped at Milestone 9, so
     * the chain they counted had no hardening pass: runHarden re-runs the
     * worst-case corner and a paired-seed sample for each lever it tries, and
     * that is most of the difference (fast 108 -> 186, deep 139 -> 165). The
     * hand-composed scenarios above are unchanged, which is what says the
     * labs themselves still do the same work per stage.
     *
     * Then three more each (186 -> 189, 165 -> 168) when the explorer began
     * resolving a candidate's named material: the lookups themselves, and a
     * heat path it used to drop for want of a conductivity.
     */
    { depth: "fast" as const, expected: { calls: 189, distinct: 183, repeated: 6 } },
    { depth: "deep" as const, expected: { calls: 168, distinct: 141, repeated: 27 } },
  ])("$depth: $expected.calls calls, $expected.repeated of them repeats", async ({ depth, expected }) => {
    const { labs, calls } = countedLabs();
    const outcome = {
      message: "Real-world checks ran.",
      labResults: { domain: "engineering", secondaryDomains: ["business"], ran: {}, compounds: [] } as unknown as LabResults,
    };
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: stubClient(),
      depth,
      labs: explorerLabs(),
      variationLabs: labs,
    } as unknown as Parameters<typeof exploreCandidates>[1]);
    expect(tally(calls)).toEqual(expected);
  });
});
