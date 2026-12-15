import {
  cheapestRespectingOrder,
  checkStepConstraints,
  describeConstraints,
  evaluateRouteConstraints,
  parseConstraints,
  parseDurationDays,
  parseMoneyUsd,
} from "../labs/constraints.js";

describe("parseMoneyUsd", () => {
  it("parses USD, GBP, and EUR symbols, codes, suffixes, and words", () => {
    expect(parseMoneyUsd("under $500")).toEqual({ amount: 500, currency: "USD", usd: 500 });
    expect(parseMoneyUsd("budget $5,000")).toEqual({ amount: 5000, currency: "USD", usd: 5000 });
    expect(parseMoneyUsd("$5k cap")).toEqual({ amount: 5000, currency: "USD", usd: 5000 });
    expect(parseMoneyUsd("seed $1.5M")).toEqual({ amount: 1_500_000, currency: "USD", usd: 1_500_000 });
    expect(parseMoneyUsd("£300")).toEqual({ amount: 300, currency: "GBP", usd: 381 });
    expect(parseMoneyUsd("€2,000")).toEqual({ amount: 2000, currency: "EUR", usd: 2180 });
    expect(parseMoneyUsd("cost under 300 pounds")).toEqual({ amount: 300, currency: "GBP", usd: 381 });
    expect(parseMoneyUsd("budget under five thousand dollars")).toEqual({ amount: 5000, currency: "USD", usd: 5000 });
    expect(parseMoneyUsd("1000 EUR max")).toEqual({ amount: 1000, currency: "EUR", usd: 1090 });
  });

  it("takes the upper bound of a range and handles zero budget", () => {
    expect(parseMoneyUsd("$500-$1,000")).toEqual({ amount: 1000, currency: "USD", usd: 1000 });
    expect(parseMoneyUsd("$500-1,000")).toEqual({ amount: 1000, currency: "USD", usd: 1000 });
    expect(parseMoneyUsd("£200 to 400")).toEqual({ amount: 400, currency: "GBP", usd: 508 });
    expect(parseMoneyUsd("zero budget")).toEqual({ amount: 0, currency: "USD", usd: 0 });
  });

  it("does not mistake weight in pounds or unlimited budget for a cap", () => {
    expect(parseMoneyUsd("weighs under 5 pounds")).toBeNull();
    expect(parseMoneyUsd("no budget limit")).toBeNull();
    expect(parseMoneyUsd("unlimited budget")).toBeNull();
  });
});

describe("parseDurationDays", () => {
  it("parses hours, days, weeks, months, years, weekends, word numbers, and ranges", () => {
    expect(parseDurationDays("48 hours")).toEqual({ days: 2, display: "48 hours" });
    expect(parseDurationDays("under 90 days")).toEqual({ days: 90, display: "90 days" });
    expect(parseDurationDays("6 weeks")).toEqual({ days: 42, display: "6 weeks" });
    expect(parseDurationDays("within 3 months")).toEqual({ days: 90, display: "3 months" });
    expect(parseDurationDays("two weeks")).toEqual({ days: 14, display: "2 weeks" });
    expect(parseDurationDays("1-2 months")).toEqual({ days: 60, display: "2 months" });
    expect(parseDurationDays("6-week timeline")).toEqual({ days: 42, display: "6 weeks" });
    expect(parseDurationDays("two-week sprint")).toEqual({ days: 14, display: "2 weeks" });
    expect(parseDurationDays("weekend project")).toEqual({ days: 2, display: "2 days" });
  });
});

describe("parseConstraints", () => {
  it("marks everything unstated when given nothing or only non-resource constraints", () => {
    const empty = parseConstraints([]);
    expect(empty.stated).toEqual([]);
    expect(empty.unstated).toEqual(["money", "time", "equipment", "skills", "jurisdiction"]);
    expect(empty.money).toEqual({ status: "unstated" });
    expect(empty.time).toEqual({ status: "unstated" });
    expect(empty.equipment).toEqual({ status: "unstated" });
    expect(empty.skills).toEqual({ status: "unstated" });
    expect(empty.jurisdiction).toEqual({ status: "unstated" });
    expect(empty.other).toEqual([]);

    const unrelated = parseConstraints(["oral dosing only"]);
    expect(unrelated.stated).toEqual([]);
    expect(unrelated.unstated).toEqual(["money", "time", "equipment", "skills", "jurisdiction"]);
    expect(unrelated.other).toEqual(["oral dosing only"]);
  });

  it("never confuses product metrics or dosing schedules with build timelines", () => {
    const parsed = parseConstraints([
      "taken three times a day",
      "half-life over 8 hours",
      "cooks a potato in five minutes",
      "lasts 10 years",
      "shelf life 2 years",
    ]);
    expect(parsed.time).toEqual({ status: "unstated" });
    expect(parsed.other).toHaveLength(5);
  });

  it("extracts multiple constraint dimensions from one sentence and keeps tightest caps", () => {
    const parsed = parseConstraints([
      "Build in a home garage for under $500 within 2 weeks",
      "Budget cap $1,200, launch in 1 month",
    ]);
    expect(parsed.money).toMatchObject({ status: "stated", maxUsd: 500 });
    expect(parsed.time).toMatchObject({ status: "stated", maxDays: 14 });
    expect(parsed.equipment).toMatchObject({
      status: "stated",
      available: ["home garage"],
      restricted: true,
    });
    expect(parsed.stated).toEqual(["money", "time", "equipment"]);
    expect(parsed.unstated).toEqual(["skills", "jurisdiction"]);
  });

  it("parses equipment availability, exclusions, and restriction wording", () => {
    const parsed = parseConstraints([
      "home garage only with 3D printer and soldering iron",
      "no wet lab, no cleanroom, without fume hood",
    ]);
    expect(parsed.equipment).toEqual({
      status: "stated",
      available: ["home garage", "3D printer", "soldering iron"],
      unavailable: ["fume hood", "wet lab", "cleanroom"],
      restricted: true,
      sources: [
        "home garage only with 3D printer and soldering iron",
        "no wet lab, no cleanroom, without fume hood",
      ],
    });
  });

  it("parses hyphenated timelines and contraction negations for equipment", () => {
    const parsed = parseConstraints(["6-week timeline", "I don't have a wet lab"]);
    expect(parsed.time).toMatchObject({ status: "stated", maxDays: 42 });
    expect(parsed.equipment).toMatchObject({
      status: "stated",
      unavailable: expect.arrayContaining(["wet lab"]),
    });
  });

  it("parses skills available and lacking", () => {
    const parsed = parseConstraints(["solo software engineer, no chemistry background, coding only"]);
    expect(parsed.skills).toEqual({
      status: "stated",
      available: ["solo", "software engineering"],
      lacking: ["chemistry"],
      restricted: true,
      sources: ["solo software engineer, no chemistry background, coding only"],
    });
  });

  it("parses jurisdiction regions and rules without false-positiving on lowercase 'us'", () => {
    const benign = parseConstraints(["help us make this lighter"]);
    expect(benign.jurisdiction).toEqual({ status: "unstated" });

    const jur = parseConstraints(["US only, FDA Class II, no animal testing"]);
    expect(jur.jurisdiction).toEqual({
      status: "stated",
      regions: ["US"],
      rules: ["FDA", "Class II", "no animal testing"],
      restricted: true,
      sources: ["US only, FDA Class II, no animal testing"],
    });
  });

  it("describes unstated constraints explicitly without guessing", () => {
    const text = describeConstraints(parseConstraints(["under $500"]));
    expect(text).toContain("- money: max $500");
    expect(text).toContain("- time: unstated (do not assume or invent)");
    expect(text).toContain("- equipment/facility: unstated (do not assume or invent)");
    expect(text).toContain("- skills: unstated (do not assume or invent)");
    expect(text).toContain("- jurisdiction: unstated (do not assume or invent)");
  });
});

describe("checkStepConstraints and evaluateRouteConstraints", () => {
  it("flags blocking violations across all 5 constraint kinds", () => {
    const constraints = parseConstraints([
      "budget under $500",
      "finish within 14 days",
      "home garage only with 3D printer, no wet lab",
      "solo software engineer, no chemistry background",
      "EU only, no animal testing",
    ]);

    const overBudgetAndTime = checkStepConstraints(
      {
        order: 1,
        action: "Order custom CNC aluminum housing",
        costEstimate: { usd: 800 },
        timeEstimate: { days: 21 },
        requiredEquipment: ["CNC"],
        requiredSkills: ["machining"],
      },
      constraints
    );
    expect(overBudgetAndTime.violations.map((v) => v.kind)).toEqual(
      expect.arrayContaining(["money", "time", "equipment"])
    );

    const wetLabAndAnimal = checkStepConstraints(
      {
        order: 2,
        action: "Synthesise 50 mg by Suzuki coupling and dose rats for FDA IND submission",
        costEstimate: { usd: 200 },
        timeEstimate: { days: 5 },
      },
      constraints
    );
    const kinds = wetLabAndAnimal.violations.map((v) => v.kind);
    expect(kinds).toContain("equipment");
    expect(kinds).toContain("skills");
    expect(kinds).toContain("jurisdiction");
    expect(wetLabAndAnimal.violations.some((v) => v.reason.includes("animal testing"))).toBe(true);
    expect(wetLabAndAnimal.violations.some((v) => v.reason.includes("US regulator"))).toBe(true);
  });

  it("does not mistake a business NDA for an FDA New Drug Application", () => {
    const constraints = parseConstraints(["EU only", "OTC only"]);
    const result = checkStepConstraints(
      {
        order: 1,
        action: "Sign an NDA with an EU supplier",
        costEstimate: { usd: 0 },
        timeEstimate: { days: 1 },
      },
      constraints
    );
    expect(result.violations.filter((v) => v.kind === "jurisdiction")).toEqual([]);
  });

  it("produces 'walkable' when stated constraints are satisfied with no gaps", () => {
    const constraints = parseConstraints([
      "under $1,000",
      "within 30 days",
      "home garage with 3D printer",
      "mechanical engineering",
    ]);
    const evaluation = evaluateRouteConstraints(
      [
        {
          order: 1,
          action: "Print enclosure on 3D printer in home garage",
          costEstimate: { usd: 150 },
          timeEstimate: { days: 3 },
          requiredEquipment: ["3D printer"],
          requiredSkills: ["CAD"],
        },
        {
          order: 2,
          action: "Assemble enclosure with hand tools and test fit",
          costEstimate: { usd: 100 },
          timeEstimate: { days: 2 },
        },
      ],
      constraints
    );

    expect(evaluation.verdict).toBe("walkable");
    expect(evaluation.blockingConstraint).toBeUndefined();
    expect(evaluation.constraintViolations).toEqual([]);
    expect(evaluation.totalEstimatedCostUsd).toBe(250);
    expect(evaluation.totalEstimatedTimeDays).toBe(5);
    expect(evaluation.cheapestStepOrder).toEqual([2, 1]);
  });

  it("produces 'walkable-with-gaps' when constraints are unstated or estimates are missing", () => {
    const constraints = parseConstraints(["under $1,000"]);
    const evaluation = evaluateRouteConstraints(
      [
        {
          order: 1,
          action: "Buy parts and assemble prototype",
          costEstimate: { usd: 200 },
          timeEstimate: { days: 4 },
        },
      ],
      constraints
    );
    expect(evaluation.verdict).toBe("walkable-with-gaps");
    expect(evaluation.gaps.some((g) => g.includes("timeline is unstated"))).toBe(true);
  });

  it("blocks on cumulative budget or cumulative time even when each step fits individually", () => {
    const constraints = parseConstraints(["budget $1,000", "within 10 days"]);
    const evaluation = evaluateRouteConstraints(
      [
        { order: 1, action: "Step A", costEstimate: { usd: 600 }, timeEstimate: { days: 6 } },
        { order: 2, action: "Step B", costEstimate: { usd: 700 }, timeEstimate: { days: 6 } },
      ],
      constraints
    );
    expect(evaluation.verdict).toBe("blocked");
    expect(evaluation.blockingConstraint).toContain("money: Total estimated cost ($1,300)");
    expect(evaluation.blockingConstraint).toContain("time: Total estimated time (12 days)");
    expect(evaluation.cheapestStepOrder).toEqual([1]);
  });

  it("orders cheapest respecting steps and skips blocked or unbudgetable steps", () => {
    const constraints = parseConstraints(["budget $500", "within 10 days", "no wet lab"]);
    const steps = [
      {
        order: 1,
        action: "Expensive part",
        costEstimate: { usd: 450 },
        timeEstimate: { days: 2 },
      },
      {
        order: 2,
        action: "Run HPLC in wet lab",
        costEstimate: { usd: 50 },
        timeEstimate: { days: 1 },
        requiredEquipment: ["wet lab"],
      },
      {
        order: 3,
        action: "Buy basic fasteners",
        costEstimate: { usd: 80 },
        timeEstimate: { days: 1 },
      },
      {
        order: 4,
        action: "Print bracket",
        costEstimate: { usd: 120 },
        timeEstimate: { days: 3 },
      },
    ];
    const evalResult = evaluateRouteConstraints(steps, constraints);
    // Step 2 is blocked by wet lab; remaining sorted by cost: 3 ($80), 4 ($120), 1 ($450 -> exceeds $500 cumulative).
    expect(evalResult.cheapestStepOrder).toEqual([3, 4]);
    expect(
      cheapestRespectingOrder(
        steps,
        steps.map(() => [{ kind: "money", severity: "blocking", reason: "blocked" }]),
        constraints
      )
    ).toEqual([]);
  });
});
