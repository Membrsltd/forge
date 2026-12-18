import {
  describeBuildRoute,
  planBuildRoute,
  type BuildRoute,
} from "../labs/build-route.js";
import type { LabResults, ParsedIdeaInput } from "../db.js";

type SurvivalInput = Pick<
  NonNullable<LabResults["explorer"]>,
  "variation" | "redesign" | "redesignPath" | "margin" | "stressMix" | "hardening"
>;

const idea: ParsedIdeaInput = {
  title: "Cantilever bracket for rooftop sensor",
  summary: "An aluminum bracket supporting a 15 kg sensor package in wind.",
  constraints: ["budget under $1,000", "within 14 days"],
  assumptions: [],
  targetUsers: [],
  environment: ["outdoor"],
  risks: [],
};

const candidate = {
  id: "c1",
  title: "6061-T6 aluminum bracket, 6 mm wall",
  rationale: "Lightweight extruded bracket sized for nominal load.",
  domain: "engineering" as const,
  score: 82,
  novel: false,
  realNumbers: {
    safetyFactor: 2.1,
    stressMPa: 118,
    deflectionMm: 1.4,
    materialName: "6061-T6 aluminum",
  },
};

const BASE_STEPS = [
  {
    action: "Machine the 6061-T6 bracket with 10 mm wall thickness on a CNC mill.",
    success: "Wall thickness measures 10.0 +/- 0.1 mm with calipers.",
    grounding: ["safetyFactor", "materialName"],
    assumptions: ["Stock billet is certified 6061-T6."],
    costUsd: 220,
    timeDays: 3,
  },
  {
    action: "Re-measure deflection and bending stress of the revised 10 mm bracket under 1.5x test load.",
    success: "Measured deflection is below 2 mm with no permanent set.",
    grounding: ["deflectionMm", "stressMPa"],
    assumptions: [],
    costUsd: 120,
    timeDays: 2,
  },
];

const clientReturning = (payload: unknown) => {
  const prompts: string[] = [];
  return {
    prompts,
    client: {
      chat: async (messages: any) => {
        prompts.push(String(messages[messages.length - 1]?.content ?? ""));
        return typeof payload === "string" ? payload : JSON.stringify(payload);
      },
    },
  };
};

const planWith = async (
  payload: unknown,
  survival?: SurvivalInput,
  candOver: Partial<typeof candidate> = {}
) => {
  const scripted = clientReturning(payload);
  const route = await planBuildRoute({
    parsedIdea: idea,
    candidate: { ...candidate, ...candOver },
    survival,
    client: scripted.client,
  });
  return { route, prompt: scripted.prompts[0] ?? "" };
};

describe("build route with survival records", () => {
  it("applies a single kept repair, warns that realNumbers predate the change, and omits variation.broke", async () => {
    const survival: SurvivalInput = {
      variation: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        baseline: { safetyFactor: 2.1 },
        outcomes: [],
        notModelled: [],
        survived: ["nominal load"],
        broke: [{ label: "safety factor", underConditions: ["2x gust load"], subsystem: "beam" }],
      },
      redesign: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        attempts: [
          {
            lever: "wall_thickness_10mm",
            label: "Increase wall thickness",
            variable: "wallThicknessMm",
            from: 6,
            to: 10,
            breaksBefore: 1,
            breaksAfter: 0,
            fixed: ["safety factor"],
            regressed: [],
            verdict: "kept",
          },
          {
            lever: "swap_steel",
            label: "Switch to mild steel",
            variable: "material",
            from: "6061-T6",
            to: "A36 steel",
            breaksBefore: 1,
            breaksAfter: 1,
            fixed: [],
            regressed: ["mass"],
            verdict: "rejected",
          },
        ],
        kept: {
          lever: "wall_thickness_10mm",
          label: "Increase wall thickness",
          variable: "wallThicknessMm",
          from: 6,
          to: 10,
          breaksBefore: 1,
          breaksAfter: 0,
          fixed: ["safety factor"],
          regressed: [],
        },
      },
    };

    const { route, prompt } = await planWith({ steps: BASE_STEPS }, survival);

    expect(route.designChanges).toHaveLength(1);
    expect(route.designChanges?.[0]).toMatchObject({
      stage: "repair",
      label: "Increase wall thickness",
      variable: "wallThicknessMm",
      from: 6,
      to: 10,
    });
    expect(route.designChanges?.[0].why).toContain("safety factor");
    expect(route.knownBreaks).toBeUndefined();

    // Prompt must instruct the model to build the changed design using the new values
    expect(prompt).toContain("wallThicknessMm");
    expect(prompt).toContain("6");
    expect(prompt).toContain("10");
    expect(prompt).not.toContain("A36 steel");
    expect(prompt.toLowerCase()).toContain("before");

    // Old figures labelled as measured before changes; computational prediction stated
    expect(route.designNote).toBeDefined();
    expect(route.designNote!.toLowerCase()).toContain("first proposed");
    expect(route.designNote!.toLowerCase()).toContain("computational prediction");
    expect(route.unmeasured.some((u) => u.toLowerCase().includes("first proposed"))).toBe(true);
    // BASE_STEPS includes a re-measurement step, so no missing-remeasurement warning
    expect(route.unmeasured.some((u) => u.toLowerCase().includes("no step to re-measure"))).toBe(false);

    const text = describeBuildRoute(route);
    expect(text).toContain("Design note:");
    expect(text).toContain("wallThicknessMm");
    expect(text).toContain("before design changes");
  });

  it("records in unmeasured when the model omits a step to re-measure the changed part", async () => {
    const survival: SurvivalInput = {
      redesign: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        attempts: [],
        kept: {
          lever: "wall_thickness_10mm",
          label: "Increase wall thickness",
          variable: "wallThicknessMm",
          from: 6,
          to: 10,
          breaksBefore: 1,
          breaksAfter: 0,
          fixed: ["safety factor"],
          regressed: [],
        },
      },
    };

    const { route } = await planWith(
      {
        steps: [
          {
            action: "Order 10 mm aluminum plate from supplier.",
            success: "Plate arrives in good condition.",
            grounding: ["materialName"],
            assumptions: [],
            costUsd: 100,
            timeDays: 2,
          },
          {
            action: "Bolt the bracket onto the rooftop mast.",
            success: "Bracket is mounted flush.",
            grounding: [],
            assumptions: [],
            costUsd: 50,
            timeDays: 1,
          },
        ],
      },
      survival
    );

    expect(route.unmeasured.some((u) => u.toLowerCase().includes("re-measure"))).toBe(true);
  });

  it("lists every step of a multi-step redesignPath in order, even when not fully saved, and keeps stillBreaking", async () => {
    const survival: SurvivalInput = {
      variation: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        baseline: { safetyFactor: 2.1 },
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [
          { label: "safety factor", underConditions: ["2x gust load"] },
          { label: "tip deflection", underConditions: ["2x gust load", "thermal soak"] },
        ],
      },
      redesignPath: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        steps: [
          {
            order: 1,
            lever: "thicken_wall",
            label: "Thicken wall",
            variable: "wallThicknessMm",
            from: 6,
            to: 9,
            breaksBefore: 2,
            breaksAfter: 1,
            fixed: ["safety factor"],
          },
          {
            order: 2,
            lever: "add_rib",
            label: "Increase web depth",
            variable: "webDepthMm",
            from: 20,
            to: 32,
            breaksBefore: 1,
            breaksAfter: 1,
            fixed: [],
          },
        ],
        breaksAtStart: 2,
        breaksAtEnd: 1,
        saved: false,
        stillBreaking: [{ label: "tip deflection", underConditions: ["2x gust load", "thermal soak"] }],
        stoppedBecause: "stalled",
      },
    };

    const { route } = await planWith({ steps: BASE_STEPS }, survival);

    expect(route.designChanges).toHaveLength(2);
    expect(route.designChanges?.map((c) => [c.stage, c.variable, c.from, c.to])).toEqual([
      ["repair", "wallThicknessMm", 6, 9],
      ["repair", "webDepthMm", 20, 32],
    ]);
    expect(route.knownBreaks).toEqual(["tip deflection (under 2x gust load, thermal soak)"]);
    // variation.broke should NOT be added because repair steps were kept
    expect(route.knownBreaks?.some((b) => b.includes("safety factor"))).toBe(false);
  });

  it("chains hardening on top of a repair and uses afterCorner when kept, stressMix corner otherwise", async () => {
    const survival: SurvivalInput = {
      redesign: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        attempts: [],
        kept: {
          lever: "thicken_wall",
          label: "Thicken wall",
          variable: "wallThicknessMm",
          from: 6,
          to: 10,
          breaksBefore: 1,
          breaksAfter: 0,
          fixed: ["safety factor"],
          regressed: [],
        },
      },
      stressMix: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        stoppedBecause: "complete",
        subsystems: [
          {
            subsystem: "beam",
            label: "Main beam",
            nominalVerdict: "holds",
            axes: [],
            corner: {
              factors: { load: 1.8, temp: 1.3 },
              verdict: "breaks",
              held: false,
              note: "Yielded at worst-case load + temp",
            },
            labCalls: 5,
          },
          {
            subsystem: "fasteners",
            label: "Mount fasteners",
            nominalVerdict: "holds",
            axes: [],
            corner: {
              factors: { shear: 1.7, vibration: 1.5 },
              verdict: "breaks",
              held: false,
              note: "Shear margin exhausted",
            },
            labCalls: 4,
          },
          {
            subsystem: "enclosure",
            label: "Sensor housing",
            nominalVerdict: "holds",
            axes: [],
            corner: {
              factors: { wind: 1.6 },
              verdict: "breaks",
              held: false,
              note: "Buckled at worst wind",
            },
            labCalls: 4,
          },
        ],
      },
      hardening: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        stoppedBecause: "complete",
        subsystems: [
          {
            subsystem: "beam",
            label: "Main beam",
            trigger: "corner broke",
            beforeCorner: { factors: { load: 1.8, temp: 1.3 }, verdict: "breaks", held: false },
            afterCorner: { factors: { load: 1.8, temp: 1.3 }, verdict: "holds", held: true },
            attempts: [
              {
                lever: "swap_7075",
                label: "Upgrade alloy to 7075-T6",
                variable: "material",
                from: "6061-T6",
                to: "7075-T6",
                corner: { factors: { load: 1.8, temp: 1.3 }, verdict: "holds", held: true },
                verdict: "kept",
                reason: "Worst-case corner now holds",
              },
              {
                lever: "titanium",
                label: "Switch to Ti-6Al-4V",
                variable: "material",
                from: "6061-T6",
                to: "Ti-6Al-4V",
                verdict: "rejected",
                reason: "Too heavy",
              },
            ],
            kept: {
              lever: "swap_7075",
              label: "Upgrade alloy to 7075-T6",
              variable: "material",
              from: "6061-T6",
              to: "7075-T6",
              corner: { factors: { load: 1.8, temp: 1.3 }, verdict: "holds", held: true },
              reason: "Worst-case corner now holds",
            },
            labCalls: 3,
          },
          {
            subsystem: "fasteners",
            label: "Mount fasteners",
            trigger: "corner broke",
            beforeCorner: { factors: { shear: 1.7, vibration: 1.5 }, verdict: "breaks", held: false },
            afterCorner: {
              factors: { shear: 1.7, vibration: 1.5 },
              verdict: "breaks",
              held: false,
              note: "Still breaks at corner despite higher sample share",
            },
            attempts: [],
            kept: {
              lever: "m8_bolts",
              label: "Upsize bolts to M8",
              variable: "boltDiameterMm",
              from: 6,
              to: 8,
              corner: {
                factors: { shear: 1.7, vibration: 1.5 },
                verdict: "breaks",
                held: false,
                note: "Still breaks at corner despite higher sample share",
              },
              reason: "Improved sample survival from 40% to 75%",
            },
            labCalls: 3,
          },
          {
            subsystem: "enclosure",
            label: "Sensor housing",
            trigger: "corner broke",
            beforeCorner: { factors: { wind: 1.6 }, verdict: "breaks", held: false },
            attempts: [
              {
                lever: "thicker_lid",
                label: "Thicken lid",
                variable: "lidMm",
                from: 2,
                to: 4,
                verdict: "not-run",
                reason: "Skipped",
              },
            ],
            labCalls: 1,
          },
        ],
      },
    };

    const { route, prompt } = await planWith({ steps: BASE_STEPS }, survival);

    // Repair first, then kept hardening changes; rejected and not-run never appear
    expect(route.designChanges).toHaveLength(3);
    expect(route.designChanges?.map((c) => [c.stage, c.subsystem, c.variable, c.from, c.to])).toEqual([
      ["repair", undefined, "wallThicknessMm", 6, 10],
      ["hardening", "beam", "material", "6061-T6", "7075-T6"],
      ["hardening", "fasteners", "boltDiameterMm", 6, 8],
    ]);
    expect(prompt).not.toContain("Ti-6Al-4V");
    expect(prompt).not.toContain("lidMm");

    // beam held after hardening -> NOT in knownBreaks
    expect(route.knownBreaks?.some((b) => b.includes("Main beam"))).toBe(false);
    // fasteners kept a change whose afterCorner still breaks -> IN knownBreaks with afterCorner detail
    expect(route.knownBreaks?.some((b) => b.includes("Mount fasteners") && b.includes("Still breaks at corner"))).toBe(true);
    // enclosure had no kept change -> uses stressMix corner -> IN knownBreaks
    expect(route.knownBreaks?.some((b) => b.includes("Sensor housing") && b.includes("Buckled at worst wind"))).toBe(true);

    const text = describeBuildRoute(route);
    expect(text).toContain("Known breaks:");
    expect(text).toContain("Mount fasteners");
    expect(text).toContain("Sensor housing");
  });

  it("puts variation.broke in knownBreaks when no repair was kept, and treats not-run/error corners as unmeasured", async () => {
    const survival: SurvivalInput = {
      variation: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        baseline: { safetyFactor: 2.1 },
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [{ label: "bending stress", underConditions: ["2x gust load"], subsystem: "beam" }],
        untested: [{ subsystem: "corrosion", why: "no salt-spray model available" }],
      },
      redesign: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        attempts: [
          {
            lever: "swap_steel",
            label: "Switch to steel",
            variable: "material",
            from: "6061-T6",
            to: "A36 steel",
            breaksBefore: 1,
            breaksAfter: 1,
            fixed: [],
            regressed: [],
            verdict: "rejected",
          },
        ],
      },
      stressMix: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        stoppedBecause: "complete",
        subsystems: [
          {
            subsystem: "thermal",
            label: "Thermal joint",
            nominalVerdict: "holds",
            axes: [],
            corner: {
              factors: { temp: 1.5 },
              verdict: "not-run",
              held: false,
              note: "Lab drew no line",
            },
            labCalls: 1,
          },
          {
            subsystem: "vibration",
            label: "Vibration mount",
            nominalVerdict: "holds",
            axes: [],
            corner: {
              factors: { freq: 1.4 },
              verdict: "breaks",
              held: false,
              error: "solver timed out",
            },
            labCalls: 1,
          },
        ],
      },
    };

    const { route } = await planWith({ steps: BASE_STEPS }, survival);

    expect(route.designChanges).toBeUndefined();
    expect(route.knownBreaks).toEqual(["beam: bending stress (under 2x gust load)"]);
    // Not-run and error corners must NOT be in knownBreaks
    expect(route.knownBreaks?.some((b) => b.includes("Thermal joint"))).toBe(false);
    expect(route.knownBreaks?.some((b) => b.includes("Vibration mount"))).toBe(false);
    // They MUST be in unmeasured, along with variation.untested
    expect(route.unmeasured.some((u) => u.includes("Thermal joint"))).toBe(true);
    expect(route.unmeasured.some((u) => u.includes("Vibration mount") && u.includes("solver timed out"))).toBe(true);
    expect(route.unmeasured.some((u) => u.includes("corrosion") && u.includes("no salt-spray model available"))).toBe(true);
  });

  it("records stages stopped by budget or cancellation in unmeasured", async () => {
    const survival: SurvivalInput = {
      redesignPath: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        steps: [],
        breaksAtStart: 1,
        breaksAtEnd: 1,
        saved: false,
        stillBreaking: [],
        stoppedBecause: "budget",
      },
      margin: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        margins: [],
        combined: [],
        stoppedBecause: "budget",
        notReached: ["thermal", "fatigue"],
      },
      stressMix: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        subsystems: [],
        stoppedBecause: "cancelled",
        notReached: ["fasteners"],
      },
      hardening: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        subsystems: [],
        stoppedBecause: "budget",
        notReached: ["beam"],
      },
    };

    const { route } = await planWith({ steps: BASE_STEPS }, survival);

    expect(route.unmeasured.some((u) => u.includes("redesign path") && u.includes("budget"))).toBe(true);
    expect(route.unmeasured.some((u) => u.includes("margin") && u.includes("budget") && u.includes("thermal"))).toBe(true);
    expect(route.unmeasured.some((u) => u.includes("stress-mix") && u.includes("cancelled") && u.includes("fasteners"))).toBe(true);
    expect(route.unmeasured.some((u) => u.includes("hardening") && u.includes("budget") && u.includes("beam"))).toBe(true);
    expect(route.designNote?.toLowerCase()).toContain("computational prediction");
  });

  it("still returns designChanges, designNote, and knownBreaks on the model-failure path", async () => {
    const survival: SurvivalInput = {
      redesignPath: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        steps: [
          {
            order: 1,
            lever: "thicken_wall",
            label: "Thicken wall",
            variable: "wallThicknessMm",
            from: 6,
            to: 10,
            breaksBefore: 2,
            breaksAfter: 1,
            fixed: ["safety factor"],
          },
        ],
        breaksAtStart: 2,
        breaksAtEnd: 1,
        saved: false,
        stillBreaking: [{ label: "tip deflection", underConditions: ["2x gust load"] }],
        stoppedBecause: "stalled",
      },
    };

    const route = await planBuildRoute({
      parsedIdea: idea,
      candidate,
      survival,
      client: {
        chat: async () => {
          throw new Error("503 Service Unavailable");
        },
      },
    });

    expect(route.error).toContain("503 Service Unavailable");
    expect(route.steps).toEqual([]);
    expect(route.designChanges).toHaveLength(1);
    expect(route.designChanges?.[0]).toMatchObject({
      stage: "repair",
      variable: "wallThicknessMm",
      from: 6,
      to: 10,
    });
    expect(route.designNote).toBeDefined();
    expect(route.designNote!.toLowerCase()).toContain("first proposed");
    expect(route.designNote!.toLowerCase()).toContain("computational prediction");
    expect(route.knownBreaks).toEqual(["tip deflection (under 2x gust load)"]);
    expect(route.unmeasured.some((u) => u.toLowerCase().includes("first proposed"))).toBe(true);
  });

  it("produces identical output and prompt when survival is absent or has nothing kept, broken, untested, or stopped early", async () => {
    const withoutSurvival = await planWith({ steps: BASE_STEPS });

    const cleanSurvival: SurvivalInput = {
      variation: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        baseline: { safetyFactor: 2.1 },
        outcomes: [],
        notModelled: [],
        survived: ["2x gust load"],
        broke: [],
        untested: [],
      },
      redesign: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        attempts: [
          {
            lever: "swap_steel",
            label: "Switch to steel",
            variable: "material",
            from: "6061-T6",
            to: "A36 steel",
            breaksBefore: 0,
            breaksAfter: 0,
            fixed: [],
            regressed: [],
            verdict: "rejected",
          },
        ],
      },
      margin: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        margins: [],
        combined: [],
        stoppedBecause: "complete",
      },
      stressMix: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        stoppedBecause: "complete",
        subsystems: [
          {
            subsystem: "beam",
            label: "Main beam",
            nominalVerdict: "holds",
            axes: [],
            corner: { factors: { load: 1.5 }, verdict: "holds", held: true },
            labCalls: 3,
          },
        ],
      },
      hardening: {
        candidateId: "c1",
        candidateTitle: candidate.title,
        attempted: true,
        subsystems: [],
        stoppedBecause: "nothing-to-harden",
      },
    };

    const withCleanSurvival = await planWith({ steps: BASE_STEPS }, cleanSurvival);

    expect(withCleanSurvival.prompt).toBe(withoutSurvival.prompt);
    expect(withCleanSurvival.route).toEqual(withoutSurvival.route);
    expect(describeBuildRoute(withCleanSurvival.route)).toBe(describeBuildRoute(withoutSurvival.route));
    expect("designChanges" in withCleanSurvival.route).toBe(false);
    expect("designNote" in withCleanSurvival.route).toBe(false);
    expect("knownBreaks" in withCleanSurvival.route).toBe(false);
  });
});
