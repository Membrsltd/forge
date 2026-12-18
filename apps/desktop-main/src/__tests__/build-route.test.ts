import {
  availableMeasurements,
  groundRoute,
  planBuildRoute,
  describeBuildRoute,
  type BuildRoute,
} from "../labs/build-route.js";
import { measureCoverage } from "../labs/candidate-coverage.js";
import { parseConstraints } from "../labs/constraints.js";
import type { ParsedIdeaInput } from "../db.js";

/**
 * Turning the winning candidate into a route to building it.
 *
 * The prototype stage already writes a build plan, but it writes it from the
 * idea brief: it never sees the candidate exploration invented, and it never
 * sees a single number any lab measured. So a run could dock a molecule at
 * -9.2 kcal/mol, compute its drug-likeness and size a bracket at a safety
 * factor of 2.6, then hand the reader a plan mentioning none of it.
 *
 * The load-bearing part of this is that the grounding is checked rather than
 * trusted. A model asked to cite measurements will cite measurements,
 * including ones that do not exist, and a fabricated citation is worse than
 * none because it reads as evidence.
 *
 * Offline throughout — no key, no network, no Python.
 */

const idea: ParsedIdeaInput = {
  title: "A longer-lasting anti-inflammatory",
  summary: "Something for joint pain that does not have to be taken three times a day.",
  constraints: ["oral dosing only"],
  assumptions: [],
  targetUsers: [],
  environment: [],
  risks: [],
};

const realNumbers: Record<string, unknown> = {
  smilesParsed: true,
  qed: 0.74,
  logP: 3.1,
  molecularWeight: 412.5,
  lipinskiBreaks: [],
  bestAffinityKcalPerMol: -9.2,
  receptorLabel: "COX-2",
  receptorSource: "bundled PDB 5KIR",
  // Bookkeeping, not a measurement a step can rest on.
  smiles: "CCO",
};

const candidate = {
  id: "x1",
  title: "Hybrid: pocket binder on a drug-like scaffold",
  rationale: "Graft the hydrophobic arm onto the drug-like scaffold.",
  domain: "drug" as const,
  score: 85,
  novel: true,
  smiles: "CCO",
  realNumbers,
  outcomes: ["Vina best affinity -9.2 kcal/mol", "QED 0.74"],
  tested: measureCoverage({ domain: "drug", realNumbers, novel: true }),
};

const STEPS = [
  {
    action: "Synthesise 50 mg of the hybrid by Suzuki coupling of the arm onto the scaffold.",
    success: "LC-MS shows a single peak at the expected mass and >95% purity by HPLC.",
    grounding: ["molecularWeight", "smilesParsed"],
    assumptions: ["The coupling tolerates the substitution pattern; nothing in this run modelled the synthesis."],
  },
  {
    action: "Run a COX-2 enzymatic inhibition assay against celecoxib as a positive control.",
    success: "IC50 below 100 nM with a Hill slope near 1.",
    grounding: ["bestAffinityKcalPerMol", "receptorLabel"],
    assumptions: [],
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

const plan = async (payload: unknown, over: Partial<typeof candidate> = {}) => {
  const scripted = clientReturning(payload);
  const route = await planBuildRoute({
    parsedIdea: idea,
    candidate: { ...candidate, ...over },
    client: scripted.client,
  });
  return { route, prompt: scripted.prompts[0] ?? "" };
};

describe("the measurements a route may draw on", () => {
  it("labels each recorded number so a reader can tell what it is", () => {
    const measurements = availableMeasurements(realNumbers);
    expect(measurements).toContainEqual({
      key: "bestAffinityKcalPerMol",
      label: "best docked binding affinity",
      value: "-9.2 kcal/mol",
    });
    expect(measurements).toContainEqual({ key: "qed", label: "drug-likeness (QED, 0–1)", value: "0.74" });
    expect(measurements).toContainEqual({
      key: "smilesParsed",
      label: "structure parses as a valid molecule",
      value: "yes",
    });
    expect(measurements).toContainEqual({ key: "lipinskiBreaks", label: "Lipinski rule violations", value: "none" });
  });

  it("leaves out bookkeeping that is not a measurement", () => {
    expect(availableMeasurements(realNumbers).map((m) => m.key)).not.toContain("smiles");
  });

  /**
   * Boltz-2's own output says its absolute figures are not calibrated to
   * anything. An uncalibrated number must not become the ground under a build
   * step, so only its ordering survives.
   */
  it("withholds Boltz-2's uncalibrated absolute figures but keeps its ordering", () => {
    const keys = availableMeasurements({
      boltz2RelativeScore: 0.81,
      boltz2Rank: 1,
      boltz2EstimatedIc50Um: 0.04,
      boltz2KcalPerMol: -11.2,
      boltz2LigandIptm: 0.77,
      boltz2NotCalibrated: true,
    }).map((m) => m.key);
    expect(keys).toEqual(["boltz2Rank", "boltz2RelativeScore"]);
  });

  it("offers an unrecognised key under its own name rather than dropping it", () => {
    expect(availableMeasurements({ somethingNew: 42 })).toEqual([
      { key: "somethingNew", label: "somethingNew", value: "42" },
    ]);
  });

  it("drops keys with nothing in them", () => {
    expect(availableMeasurements({ qed: null, logP: undefined, receptorLabel: "", nested: { a: 1 } })).toEqual([]);
  });
});

describe("checking the grounding rather than trusting it", () => {
  it("keeps a citation that resolves to a real measurement", async () => {
    const { route } = await plan({ steps: STEPS });
    expect(route.steps[1].grounding).toEqual([
      { key: "bestAffinityKcalPerMol", label: "best docked binding affinity", value: "-9.2 kcal/mol" },
      { key: "receptorLabel", label: "protein docked against", value: "COX-2" },
    ]);
    expect(route.error).toBeUndefined();
  });

  /**
   * The failure this exists to stop: a step that cites a figure nobody
   * produced reads as evidence. The citation is removed from the grounding and
   * named in the assumptions, so the claim is visible rather than silently
   * swallowed.
   */
  it("strips a citation to something nothing measured, and says it did", async () => {
    const { route } = await plan({
      steps: [
        {
          action: "Dose rats at 10 mg/kg and measure plasma half-life.",
          success: "Half-life over 8 hours.",
          grounding: ["bestAffinityKcalPerMol", "plasmaHalfLifeHours", "oralBioavailability"],
          assumptions: [],
        },
      ],
    });
    expect(route.steps[0].grounding.map((item) => item.key)).toEqual(["bestAffinityKcalPerMol"]);
    expect(route.steps[0].assumptions).toEqual([
      '"plasmaHalfLifeHours" was cited as measured, but nothing in this run measured it',
      '"oralBioavailability" was cited as measured, but nothing in this run measured it',
    ]);
    expect(route.unmeasured).toContain('"plasmaHalfLifeHours" was cited as measured, but nothing in this run measured it');
  });

  it("does not let a step claim the same measurement twice", async () => {
    const { route } = await plan({
      steps: [{ action: "Do the thing.", success: "It worked.", grounding: ["qed", "qed", "qed"] }],
    });
    expect(route.steps[0].grounding).toHaveLength(1);
  });

  it("marks a step that rests on no measurement at all", async () => {
    const { route } = await plan({
      steps: [{ action: "Decide the dosage form.", success: "A form is chosen.", grounding: [] }],
    });
    expect(route.steps[0].grounding).toEqual([]);
    expect(describeBuildRoute(route)).toContain(
      "Grounded in: nothing measured in this run — this step rests on judgement alone."
    );
  });

  it("survives a step that omits grounding and assumptions entirely", async () => {
    const { route } = await plan({ steps: [{ action: "Build it." }] });
    expect(route.steps[0]).toMatchObject({
      order: 1,
      action: "Build it.",
      successCriterion: "No success criterion was given for this step.",
      grounding: [],
      assumptions: [],
    });
  });

  it("drops a step with no action and renumbers what is left", async () => {
    const { route } = await plan({
      steps: [{ action: "   ", success: "x" }, STEPS[0], STEPS[1]],
    });
    expect(route.steps.map((step) => step.order)).toEqual([1, 2]);
    expect(route.steps[0].action).toBe(STEPS[0].action);
  });

  it("caps how long a route can get", async () => {
    const { route } = await plan({
      steps: Array.from({ length: 20 }, (_, i) => ({ action: `Step ${i}`, success: "done" })),
    });
    expect(route.steps).toHaveLength(12);
  });
});

describe("the gaps the route rests on", () => {
  /**
   * Whether or not any step admits it, a check the candidate was never tested
   * on is something the whole route is resting on. The candidate here was
   * docked and profiled but never run against any database, and for an
   * invented molecule those lookups do not apply — so the gap that remains is
   * the real one.
   */
  it("folds in what the candidate itself was never tested on", async () => {
    const thin = {
      ...candidate,
      realNumbers: { smilesParsed: true, qed: 0.74 },
      tested: measureCoverage({ domain: "drug", realNumbers: { smilesParsed: true, qed: 0.74 }, novel: true }),
    };
    const { route } = await plan({ steps: [{ action: "Make it.", success: "Made." }] }, thin);
    expect(thin.tested.missing.length).toBeGreaterThan(0);
    for (const missing of thin.tested.missing) {
      expect(route.unmeasured).toContain(`never measured for this candidate: ${missing}`);
    }
  });

  it("does not repeat the same gap twice", async () => {
    const { route } = await plan({
      steps: [
        { action: "A", success: "a", assumptions: ["the supplier can source the reagent"] },
        { action: "B", success: "b", assumptions: ["the supplier can source the reagent"] },
      ],
    });
    expect(route.unmeasured.filter((item) => item === "the supplier can source the reagent")).toHaveLength(1);
  });

  it("tells the model where the holes are, and that it must say what it assumes", async () => {
    const { prompt } = await plan({ steps: STEPS });
    expect(prompt).toContain("These are the only measurements from this run");
    expect(prompt).toContain("- bestAffinityKcalPerMol: best docked binding affinity = -9.2 kcal/mol");
    expect(prompt).toContain("Use only keys from the list.");
    expect(prompt).toContain("do not cite a key that is not listed, and do not invent one");
    expect(prompt).toContain("what this step takes on trust because nothing in this run measured it");
    // This candidate was docked and profiled, and for an invented molecule the
    // database lookups do not apply, so it has no gaps to warn about.
    expect(candidate.tested.missing).toEqual([]);
    expect(prompt).not.toContain("This candidate was never tested on:");
  });

  it("names the candidate's own gaps to the model when it has any", async () => {
    const thin = { smilesParsed: true, qed: 0.74 };
    const { prompt } = await plan({ steps: STEPS }, {
      realNumbers: thin,
      tested: measureCoverage({ domain: "drug", realNumbers: thin, novel: true }),
    });
    expect(prompt).toContain("This candidate was never tested on: binding affinity against a protein (docking)");
    expect(prompt).toContain("Any step that depends on one of those must say so in its assumptions.");
  });

  it("tells the model when nothing at all was measured", async () => {
    const { prompt } = await plan({ steps: [{ action: "Make it.", success: "Made." }] }, {
      realNumbers: {},
      tested: measureCoverage({ domain: "drug", realNumbers: {}, novel: true }),
    });
    expect(prompt).toContain("(nothing was measured for this candidate)");
  });
});

describe("a candidate nobody has ever made", () => {
  it("requires the route to start by producing the thing", async () => {
    const { prompt } = await plan({ steps: STEPS });
    expect(prompt).toContain("This has never been made or tested by anyone.");
    expect(prompt).toContain("Every figure above is a computational prediction.");
    expect(prompt).toContain("do not write a route that assumes it already exists");
  });

  it("carries the prediction label onto the route and into the text", async () => {
    const { route } = await plan({ steps: STEPS });
    expect(route.prediction).toBe(true);
    expect(describeBuildRoute(route)).toContain(
      "a computational prediction: nobody has made or tested this, so every figure below is predicted, not observed"
    );
  });

  it("says none of that for a candidate that already exists", async () => {
    const { route, prompt } = await plan({ steps: STEPS }, { novel: false });
    expect(route.prediction).toBe(false);
    expect(prompt).not.toContain("never been made or tested by anyone");
    expect(describeBuildRoute(route)).not.toContain("computational prediction");
  });
});

describe("when no route can be produced", () => {
  it("reports a reply that is not JSON rather than inventing a route", async () => {
    const { route } = await plan("I am not going to answer that.");
    expect(route.steps).toEqual([]);
    expect(route.error).toBe("The build route could not be produced: No JSON in reply.");
  });

  it("reports a model that failed outright", async () => {
    const route = await planBuildRoute({
      parsedIdea: idea,
      candidate,
      client: {
        chat: async () => {
          throw new Error("401 Unauthorized");
        },
      },
    });
    expect(route.error).toBe("The build route could not be produced: 401 Unauthorized.");
    // The gaps are still reported, because they are facts about the run rather
    // than about the model.
    expect(route.measured.length).toBeGreaterThan(0);
  });

  it("reports an empty route", async () => {
    expect((await plan({ steps: [] })).route.error).toBe("The build route came back with no steps.");
    expect((await plan({ steps: [{ action: "" }] })).route.error).toBe(
      "The build route came back with no usable steps."
    );
  });

  it("still names the candidate it was asked about", async () => {
    const { route } = await plan("nonsense");
    expect(route).toMatchObject({ candidateId: "x1", candidateTitle: candidate.title, prediction: true });
  });
});

describe("what the route reads like", () => {
  it("shows the step, how you know it worked, and what it rests on", async () => {
    const { route } = await plan({ steps: STEPS });
    const text = describeBuildRoute(route);
    expect(text).toContain('Build route for "Hybrid: pocket binder on a drug-like scaffold"');
    expect(text).toContain("  1. Synthesise 50 mg of the hybrid by Suzuki coupling of the arm onto the scaffold.");
    expect(text).toContain("     Done when: LC-MS shows a single peak at the expected mass and >95% purity by HPLC.");
    expect(text).toContain("     Grounded in: molecular weight = 412.5 g/mol; structure parses as a valid molecule = yes");
    expect(text).toContain("     Assumes: The coupling tolerates the substitution pattern");
    expect(text).toContain("     Grounded in: best docked binding affinity = -9.2 kcal/mol; protein docked against = COX-2");
  });

  it("puts the unmeasured work where it cannot be missed", async () => {
    const { route } = await plan({ steps: STEPS });
    expect(describeBuildRoute(route)).toContain("Unmeasured, and therefore where the risk sits:");
    expect(describeBuildRoute(route)).toContain("Treat each as work to do, not as a detail.");
  });

  it("reports the reason when there is no route", () => {
    const route: BuildRoute = {
      candidateId: "x1",
      candidateTitle: "Something",
      prediction: false,
      steps: [],
      measured: [],
      unmeasured: [],
      constraints: parseConstraints([]),
      verdict: "blocked",
      blockingConstraint: "The build route came back with no steps.",
      constraintViolations: [],
      constraintGaps: [],
      cheapestStepOrder: [],
      totalEstimatedCostUsd: null,
      totalEstimatedTimeDays: null,
      error: "The build route came back with no steps.",
    };
    expect(describeBuildRoute(route)).toBe("Build route: The build route came back with no steps.");
  });
});

describe("grounding a route without going near a model", () => {
  it("is a pure function of the steps and the measurements", () => {
    const route = groundRoute({
      candidate: { id: "r0c1", title: "Plain candidate" },
      measurements: [{ key: "qed", label: "drug-likeness (QED, 0–1)", value: "0.74" }],
      steps: [{ action: "Do it", success: "Done", grounding: ["qed", "madeUp"], assumptions: ["a stated one"] }],
    });
    expect(route).toEqual({
      candidateId: "r0c1",
      candidateTitle: "Plain candidate",
      prediction: false,
      measured: [{ key: "qed", label: "drug-likeness (QED, 0–1)", value: "0.74" }],
      steps: [
        {
          order: 1,
          action: "Do it",
          successCriterion: "Done",
          grounding: [{ key: "qed", label: "drug-likeness (QED, 0–1)", value: "0.74" }],
          assumptions: [
            "a stated one",
            '"madeUp" was cited as measured, but nothing in this run measured it',
          ],
          costEstimate: { usd: null },
          timeEstimate: { days: null },
          violations: [],
        },
      ],
      unmeasured: ["a stated one", '"madeUp" was cited as measured, but nothing in this run measured it'],
      constraints: parseConstraints([]),
      verdict: "walkable-with-gaps",
      constraintViolations: [],
      constraintGaps: [
        "budget is unstated, so step 1's affordability cannot be verified",
        "timeline is unstated, so step 1's duration cannot be verified",
      ],
      cheapestStepOrder: [1],
      totalEstimatedCostUsd: null,
      totalEstimatedTimeDays: null,
    });
  });
});

describe("checking inventor constraints rather than trusting model claims", () => {
  it("strips model affordability and compliance claims and checks numeric costs in code", () => {
    const route = groundRoute({
      candidate: { id: "c1", title: "Home prototype" },
      measurements: [],
      constraints: ["budget under $500", "within 14 days", "home garage only, no wet lab"],
      steps: [
        {
          action: "Print bracket on 3D printer",
          success: "Fits test rig",
          costUsd: 120,
          timeDays: 2,
          requiredEquipment: ["3D printer"],
          affordable: true,
          withinBudget: true,
          violations: [],
        },
        {
          action: "Outsource chemical synthesis in wet lab",
          success: "Pure sample received",
          cost: "affordable",
          time: "quick",
          requiredEquipment: ["wet lab"],
          withinConstraints: true,
        },
      ],
    });

    expect(route.verdict).toBe("blocked");
    expect(route.blockingConstraint).toContain("equipment:");
    expect(route.steps[0].assumptions).toEqual([
      '"affordable" was claimed by the model, but constraint fit is checked in code rather than trusted',
      '"withinBudget" was claimed by the model, but constraint fit is checked in code rather than trusted',
    ]);
    expect(route.steps[1].costEstimate.usd).toBeNull();
    expect(route.steps[1].timeEstimate.days).toBeNull();
    expect(route.steps[1].assumptions).toEqual(
      expect.arrayContaining([
        '"withinConstraints" was claimed by the model, but constraint fit is checked in code rather than trusted',
        'cost was claimed as "affordable" without a numeric estimate — stripped; affordability is checked in code',
        'time was claimed as "quick" without a numeric estimate — stripped; timeline fit is checked in code',
      ])
    );
    expect(route.unmeasured).toContain(
      '"affordable" was claimed by the model, but constraint fit is checked in code rather than trusted'
    );
    expect(route.cheapestStepOrder).toEqual([1]);
  });

  it("produces walkable, walkable-with-gaps, and blocked verdicts end-to-end in planBuildRoute", async () => {
    const scriptedWalkable = clientReturning({
      steps: [
        {
          action: "Print enclosure on 3D printer",
          success: "Passes fit check",
          grounding: [],
          assumptions: [],
          costUsd: 150,
          timeDays: 3,
          requiredEquipment: ["3D printer"],
        },
        {
          action: "Buy fasteners and assemble",
          success: "Holds 5 kg load",
          grounding: [],
          assumptions: [],
          costUsd: 40,
          timeDays: 1,
        },
      ],
    });

    const walkableRoute = await planBuildRoute({
      parsedIdea: {
        ...idea,
        constraints: ["budget under $500", "within 14 days", "home garage with 3D printer"],
      },
      candidate: { ...candidate, novel: false, tested: undefined },
      client: scriptedWalkable.client,
    });
    expect(walkableRoute.verdict).toBe("walkable");
    expect(walkableRoute.cheapestStepOrder).toEqual([2, 1]);
    expect(walkableRoute.totalEstimatedCostUsd).toBe(190);
    expect(walkableRoute.totalEstimatedTimeDays).toBe(4);
    expect(scriptedWalkable.prompts[0]).toContain("Typed constraints (do not guess or invent any marked unstated):");
    expect(scriptedWalkable.prompts[0]).toContain("- skills: unstated (do not assume or invent)");
    expect(scriptedWalkable.prompts[0]).toContain("- jurisdiction: unstated (do not assume or invent)");

    const text = describeBuildRoute(walkableRoute);
    expect(text).toContain("Verdict: walkable");
    expect(text).toContain("Estimated totals: $190, 4 days");
    expect(text).toContain("Cheapest respecting step order: 2 -> 1");
    expect(text).toContain("Estimated: ~$150, ~3 days");

    const blockedRoute = await planBuildRoute({
      parsedIdea: {
        ...idea,
        constraints: ["budget under $100", "within 14 days"],
      },
      candidate,
      client: clientReturning({
        steps: [
          { action: "Step 1", success: "ok", costUsd: 80, timeDays: 2 },
          { action: "Step 2", success: "ok", costUsd: 50, timeDays: 2 },
        ],
      }).client,
    });
    expect(blockedRoute.verdict).toBe("blocked");
    expect(blockedRoute.blockingConstraint).toContain("money: Total estimated cost ($130) exceeds stated budget ($100)");
    expect(blockedRoute.cheapestStepOrder).toEqual([2]);
    expect(describeBuildRoute(blockedRoute)).toContain("Verdict: blocked — money: Total estimated cost ($130)");
  });

  it("handles legacy BuildRoute objects missing constraint fields in describeBuildRoute", () => {
    const legacyRoute = {
      candidateId: "x1",
      candidateTitle: "Legacy",
      prediction: false,
      steps: [
        {
          order: 1,
          action: "Build it",
          successCriterion: "Works",
          grounding: [],
          assumptions: [],
        },
      ],
      measured: [],
      unmeasured: [],
    } as unknown as BuildRoute;

    const text = describeBuildRoute(legacyRoute);
    expect(text).toContain('Build route for "Legacy":');
    expect(text).toContain("  1. Build it");
    expect(text).not.toContain("Verdict:");
  });

  it("surfaces constraint gaps on walkable-with-gaps routes and strips note/status claims and parses comma-formatted costUsd", () => {
    const route = groundRoute({
      candidate: { id: "c2", title: "Gapped prototype" },
      measurements: [],
      constraints: ["budget under $2,000"],
      steps: [
        {
          action: "Assemble PCB prototype",
          success: "Powers on cleanly",
          costUsd: "1,500",
          timeDays: 5,
          costNote: "very affordable and within budget",
          timeNote: "fits the deadline",
          verdict: "walkable",
          budgetFit: "good",
        },
      ],
    });

    expect(route.verdict).toBe("walkable-with-gaps");
    expect(route.constraintGaps).toContain("timeline is unstated, so step 1's duration cannot be verified");
    expect(route.steps[0].costEstimate).toEqual({ usd: 1500 });
    expect(route.steps[0].timeEstimate).toEqual({ days: 5 });
    expect(route.steps[0].assumptions).toEqual(
      expect.arrayContaining([
        '"budgetFit" was claimed by the model, but constraint fit is checked in code rather than trusted',
        '"verdict" was claimed by the model, but constraint fit is checked in code rather than trusted',
        'costNote claimed "very affordable and within budget" — stripped; affordability is checked in code',
        'timeNote claimed "fits the deadline" — stripped; timeline fit is checked in code',
      ])
    );
    expect(route.unmeasured).toEqual(
      expect.arrayContaining([
        '"verdict" was claimed by the model, but constraint fit is checked in code rather than trusted',
        'costNote claimed "very affordable and within budget" — stripped; affordability is checked in code',
      ])
    );

    const text = describeBuildRoute(route);
    expect(text).toContain("Verdict: walkable-with-gaps");
    expect(text).toContain("Constraint gaps: timeline is unstated, so step 1's duration cannot be verified");
  });

  it("flags a route step needing equipment the inventor lacks as a constraint gap", async () => {
    const equipmentSteps = {
      steps: [
        {
          action: "Print housing on 3D printer",
          success: "Fits electronics board",
          grounding: [],
          assumptions: [],
          costUsd: 120,
          timeDays: 2,
          requiredEquipment: ["3D printer"],
        },
        {
          action: "Machine aluminum mount on CNC mill",
          success: "Holds 10 kg load",
          grounding: [],
          assumptions: [],
          costUsd: 250,
          timeDays: 3,
          requiredEquipment: ["CNC mill"],
        },
      ],
    };

    const route = await planBuildRoute({
      parsedIdea: {
        ...idea,
        constraints: ["budget under $1,000", "within 14 days", "have a 3D printer"],
      },
      candidate: { ...candidate, novel: false, tested: undefined },
      client: clientReturning(equipmentSteps).client,
    });

    expect(route.verdict).toBe("walkable-with-gaps");
    expect(route.constraintViolations).toEqual([]);
    expect(route.constraintGaps).toContain('step 2 requires "CNC mill", which is not listed in stated equipment');

    const text = describeBuildRoute(route);
    expect(text).toContain("Verdict: walkable-with-gaps");
    expect(text).toContain("Constraint gaps:");
    expect(text).toContain("CNC mill");

    const overrideRoute = await planBuildRoute({
      parsedIdea: { ...idea, constraints: [] },
      candidate: { ...candidate, novel: false, tested: undefined },
      constraints: ["budget under $1,000", "within 14 days", "have a 3D printer"],
      client: clientReturning(equipmentSteps).client,
    });

    expect(overrideRoute.verdict).toBe("walkable-with-gaps");
    expect(overrideRoute.constraintViolations).toEqual([]);
    expect(overrideRoute.constraintGaps).toContain('step 2 requires "CNC mill", which is not listed in stated equipment');
  });
});
