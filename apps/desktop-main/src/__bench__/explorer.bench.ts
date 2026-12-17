/**
 * The autonomous explorer end to end, at 50 and 200 candidates, with stub
 * labs and a stub model. What is timed is the engine itself: proposal
 * parsing, measurement dispatch, scoring, coverage, de-duplication, ranking,
 * diversity seeding, crossover and the secondary-domain pass.
 */
import { runAutonomousExplorer, type ExplorerReport } from "../labs/explorer.js";
import { createSuite } from "./harness.js";
import { explorerLabs, guardOffline, idea, stubClient } from "./fixtures.js";

guardOffline();
const suite = createSuite("explorer");
afterAll(() => suite.flush());

const totalAttempted = (report: ExplorerReport) =>
  report.attempted + (report.secondary ?? []).reduce((sum, entry) => sum + entry.attempted, 0);

const run = (settings: { domain: "engineering" | "drug"; rounds: number; secondaryRounds?: number; secondaryDomains?: ("business")[]; crossoverCount?: number }) =>
  runAutonomousExplorer({
    parsedIdea: idea,
    client: stubClient(42),
    domain: settings.domain,
    rounds: settings.rounds,
    candidatesPerRound: 25,
    keepTopPerRound: 5,
    secondaryDomains: settings.secondaryDomains,
    secondaryRounds: settings.secondaryRounds,
    crossoverCount: settings.crossoverCount ?? 0,
    labs: explorerLabs(),
    budgetMs: Infinity,
  });

describe("runAutonomousExplorer", () => {
  it("50 candidates (engineering, 2 rounds x 25)", async () => {
    await suite.bench("runAutonomousExplorer/50-candidates", () => run({ domain: "engineering", rounds: 2 }), {
      meta: { domain: "engineering", rounds: 2, candidatesPerRound: 25, keepTopPerRound: 5, concurrency: 3, candidates: 50 },
      check: (report) => {
        expect(report.truncated).toBeUndefined();
        expect(totalAttempted(report)).toBe(50);
      },
    });
  });

  it("200 candidates (engineering 5 x 25 + business secondary 3 x 25)", async () => {
    await suite.bench(
      "runAutonomousExplorer/200-candidates",
      () => run({ domain: "engineering", rounds: 5, secondaryDomains: ["business"], secondaryRounds: 3 }),
      {
        meta: { domain: "engineering", rounds: 5, secondary: "business x 3 rounds", candidatesPerRound: 25, keepTopPerRound: 5, concurrency: 3, candidates: 200 },
        check: (report) => {
          expect(report.truncated).toBeUndefined();
          expect(totalAttempted(report)).toBe(200);
        },
      }
    );
  });

  it("50 drug candidates with crossover (SMILES distance path)", async () => {
    await suite.bench("runAutonomousExplorer/50-drug-candidates+crossover", () => run({ domain: "drug", rounds: 2, crossoverCount: 4 }), {
      meta: { domain: "drug", rounds: 2, candidatesPerRound: 25, keepTopPerRound: 5, crossoverCount: 4, candidates: 54 },
      check: (report) => {
        expect(report.truncated).toBeUndefined();
        // `attempted` counts the crossover candidates as well: 2 x 25 + 4.
        expect(report.attempted).toBe(54);
        expect(report.candidates.filter((candidate) => candidate.origin === "crossover")).toHaveLength(4);
      },
    });
  });
});
