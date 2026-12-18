/**
 * The pure ranking and diversity functions at scale. selectDiverseSeeds is
 * greedy max-min over candidateDistance, so its cost grows with
 * candidates x keep x selected; these sizes bracket what the explorer feeds
 * it (125 at the 5 x 25 ceiling) and well past it.
 */
import { candidateDistance, compareCandidates, selectDiverseSeeds } from "../labs/explorer.js";
import { createSuite } from "./harness.js";
import { syntheticCandidates } from "./fixtures.js";

const suite = createSuite("ranking");
afterAll(() => suite.flush());

describe("compareCandidates", () => {
  for (const size of [200, 1000, 5000]) {
    it(`sorts ${size} candidates`, async () => {
      const pool = syntheticCandidates(size);
      await suite.bench(`compareCandidates/sort-${size}`, () => [...pool].sort(compareCandidates), {
        meta: { candidates: size },
        check: (sorted) => {
          expect(sorted).toHaveLength(size);
          for (let i = 1; i < sorted.length; i += 1) expect(compareCandidates(sorted[i - 1]!, sorted[i]!)).toBeLessThanOrEqual(0);
        },
      });
    });
  }
});

describe("candidateDistance", () => {
  for (const size of [125, 200]) {
    const pairs = (size * (size - 1)) / 2;
    it(`all ${pairs} pairs of ${size} candidates`, async () => {
      const pool = syntheticCandidates(size);
      await suite.bench(
        `candidateDistance/all-pairs-${size}`,
        () => {
          let sum = 0;
          for (let i = 0; i < pool.length; i += 1) for (let j = i + 1; j < pool.length; j += 1) sum += candidateDistance(pool[i]!, pool[j]!);
          return sum;
        },
        { meta: { candidates: size, pairs }, check: (sum) => expect(sum).toBeGreaterThan(0) }
      );
    });
  }
});

describe("selectDiverseSeeds", () => {
  const cases: [number, number][] = [[50, 5], [125, 5], [200, 8], [1000, 8]];
  for (const [size, keep] of cases) {
    it(`keeps ${keep} of ${size}`, async () => {
      const ranked = syntheticCandidates(size).sort(compareCandidates);
      await suite.bench(`selectDiverseSeeds/${size}-keep-${keep}`, () => selectDiverseSeeds(ranked, keep, 0.5), {
        meta: { candidates: size, keep, diversityWeight: 0.5 },
        check: (seeds) => {
          expect(seeds).toHaveLength(keep);
          expect(seeds[0]).toBe(ranked[0]);
        },
      });
    });
  }
});
