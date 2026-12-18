/**
 * The optimised seed selection must choose exactly what the old one chose.
 *
 * selectDiverseSeeds used to recompute candidateDistance against every
 * already-picked seed on every pick, and candidateDistance re-tokenised both
 * candidates' text on every call. It now precomputes each candidate's
 * features once and keeps a running nearest-seed distance. That is only a
 * speed-up if nothing observable moves, so this file keeps a verbatim copy of
 * the old algorithm as the reference and compares the two on large inputs
 * built to stress the edges: exact ties in score and text, duplicate
 * candidates at distance zero, unscored leaders, zero scores, non-finite and
 * non-numeric measurements, empty text and mixed SMILES.
 *
 * Comparison is strict: the same candidate objects in the same order for
 * selection and ranking, and Object.is on every distance (so -0, NaN and the
 * last bit of a float all count).
 */
import {
  candidateDistance,
  compareCandidates,
  DEFAULT_DIVERSITY_WEIGHT,
  distanceFeatures,
  featureDistance,
  selectDiverseSeeds,
  type ExplorerCandidate,
} from "../labs/explorer.js";
import { makeRandom, syntheticCandidates } from "../__bench__/fixtures.js";

// ------------------------------------------------------------------ reference: the algorithm before the optimisation, verbatim

const REF_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "using", "based", "via", "over", "under", "approach", "candidate",
]);

const refTokenize = (text: string): Set<string> => {
  const tokens = new Set<string>();
  for (const part of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (part.length >= 3 && !REF_STOPWORDS.has(part)) tokens.add(part);
  }
  return tokens;
};

const refTrigrams = (text: string): Set<string> => {
  const clean = text.trim();
  const out = new Set<string>();
  if (clean.length < 3) {
    if (clean) out.add(clean);
    return out;
  }
  for (let i = 0; i <= clean.length - 3; i += 1) {
    out.add(clean.slice(i, i + 3));
  }
  return out;
};

const refJaccardDistance = (a: Set<string>, b: Set<string>): number => {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : 1 - intersection / union;
};

const REF_CATEGORICAL_MECHANISM_KEYS = ["receptorLabel", "receptorUniprot", "materialName", "circuitAnalysis", "filterShape"] as const;

const refCategoricalValue = (candidate: ExplorerCandidate, key: string): string | null => {
  const raw = candidate.realNumbers[key];
  return typeof raw === "string" && raw.trim() ? raw.trim().toLowerCase() : null;
};

const refMaterialKeyOf = (candidate: ExplorerCandidate): string | null => {
  const mat = candidate.realNumbers.material;
  if (mat && typeof mat === "object" && "key" in mat) {
    const key = (mat as { key?: unknown }).key;
    if (typeof key === "string" && key.trim()) return key.trim().toLowerCase();
  }
  return null;
};

const refCandidateDistance = (a: ExplorerCandidate, b: ExplorerCandidate): number => {
  const parts: number[] = [];

  parts.push(refJaccardDistance(refTokenize(`${a.title} ${a.rationale}`), refTokenize(`${b.title} ${b.rationale}`)));

  if (a.smiles && b.smiles) {
    parts.push(refJaccardDistance(refTrigrams(a.smiles), refTrigrams(b.smiles)));
  }

  for (const key of REF_CATEGORICAL_MECHANISM_KEYS) {
    const va = refCategoricalValue(a, key);
    const vb = refCategoricalValue(b, key);
    if (va !== null && vb !== null) parts.push(va === vb ? 0 : 1);
  }
  const matA = refMaterialKeyOf(a);
  const matB = refMaterialKeyOf(b);
  if (matA !== null && matB !== null) parts.push(matA === matB ? 0 : 1);

  const numericDiffs: number[] = [];
  for (const [key, rawA] of Object.entries(a.realNumbers)) {
    const rawB = b.realNumbers[key];
    if (typeof rawA === "number" && Number.isFinite(rawA) && typeof rawB === "number" && Number.isFinite(rawB)) {
      numericDiffs.push(Math.abs(rawA - rawB) / (Math.abs(rawA) + Math.abs(rawB) + 1e-9));
    }
  }
  if (numericDiffs.length > 0) {
    parts.push(numericDiffs.reduce((sum, value) => sum + value, 0) / numericDiffs.length);
  }

  const mean = parts.reduce((sum, value) => sum + value, 0) / parts.length;
  return Math.max(0, Math.min(1, mean));
};

const refCompareCandidates = (a: ExplorerCandidate, b: ExplorerCandidate): number => {
  const aUnscored = Boolean(a.unscored);
  const bUnscored = Boolean(b.unscored);
  if (aUnscored !== bUnscored) return aUnscored ? 1 : -1;
  if (!aUnscored && b.score !== a.score) return b.score - a.score;
  return b.tested.completeness - a.tested.completeness || b.tested.measured.length - a.tested.measured.length;
};

const refSelectDiverseSeeds = (
  ranked: ExplorerCandidate[],
  keep: number,
  diversityWeight = DEFAULT_DIVERSITY_WEIGHT
): ExplorerCandidate[] => {
  const limit = Math.max(1, Math.trunc(keep));
  if (ranked.length <= 1 || limit <= 1) return ranked.slice(0, limit);
  if (ranked.length <= limit) return [...ranked];

  const weight = Number.isFinite(diversityWeight) ? Math.max(0, Math.min(1, diversityWeight)) : DEFAULT_DIVERSITY_WEIGHT;
  if (weight === 0) return ranked.slice(0, limit);

  const best = ranked[0]!;
  const useScore = !best.unscored && best.score > 0;
  const bestCompleteness = Math.max(1, ...ranked.map((candidate) => candidate.tested.completeness));
  const quality = (candidate: ExplorerCandidate): number => {
    if (useScore) return candidate.unscored ? 0 : Math.max(0, candidate.score) / best.score;
    return (candidate.tested.completeness + 1) / (bestCompleteness + 1);
  };

  const selected: ExplorerCandidate[] = [best];
  const remaining = ranked.slice(1).map((candidate, index) => ({ candidate, index }));

  while (selected.length < limit && remaining.length > 0) {
    let bestPickIdx = 0;
    let bestObjective = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i]!.candidate;
      let minDist = Infinity;
      for (const picked of selected) {
        const dist = refCandidateDistance(candidate, picked);
        if (dist < minDist) minDist = dist;
      }
      const objective = quality(candidate) * (1 - weight + weight * minDist);
      if (objective > bestObjective + 1e-9) {
        bestObjective = objective;
        bestPickIdx = i;
      }
    }
    selected.push(remaining.splice(bestPickIdx, 1)[0]!.candidate);
  }

  return selected;
};

// ------------------------------------------------------------------ inputs built to tie

/**
 * A few hundred candidates with ties planted on purpose: exact duplicates
 * (distance 0 to each other, identical objectives), clones that differ only
 * in id, groups sharing a score and text, unscored and zero-score entries,
 * non-finite and non-numeric measurements, empty text, short and long SMILES.
 */
const tieHeavyPool = (size: number, seed: number): ExplorerCandidate[] => {
  const random = makeRandom(seed);
  const base = syntheticCandidates(Math.ceil(size * 0.6), seed);
  const out: ExplorerCandidate[] = [...base];
  let serial = 0;
  const clone = (source: ExplorerCandidate, over: Partial<ExplorerCandidate> = {}): ExplorerCandidate => ({
    ...source,
    id: `${source.id}-dup${(serial += 1)}`,
    realNumbers: { ...source.realNumbers },
    tested: { ...source.tested },
    ...over,
  });
  while (out.length < size) {
    const source = base[Math.floor(random() * base.length)]!;
    const roll = random();
    if (roll < 0.3) {
      out.push(clone(source)); // exact duplicate apart from id
    } else if (roll < 0.45) {
      out.push(clone(source, { score: 50, unscored: undefined, title: "steel truss bracket", rationale: "a welded steel truss" }));
    } else if (roll < 0.55) {
      out.push(clone(source, { score: 0, unscored: true }));
    } else if (roll < 0.62) {
      out.push(clone(source, { score: 0, unscored: undefined }));
    } else if (roll < 0.7) {
      out.push(clone(source, {
        realNumbers: { ...source.realNumbers, safetyFactor: Number.NaN, heatFlowW: Infinity, deflectionMm: "12", stressMPa: -0 },
      }));
    } else if (roll < 0.76) {
      out.push(clone(source, { title: "", rationale: "", smiles: undefined }));
    } else if (roll < 0.82) {
      out.push(clone(source, { smiles: random() < 0.5 ? "C" : "  CCO  " }));
    } else if (roll < 0.88) {
      out.push(clone(source, {
        // The same label and material spelt with and without padding and case,
        // so normalisation decides whether two of these match.
        realNumbers: {
          ...source.realNumbers,
          receptorLabel: [" COX-2 ", "cox-2", "COX-2", "EGFR "][Math.floor(random() * 4)]!,
          materialName: ["", " S275 steel ", "s275 STEEL", String(source.realNumbers.materialName)][Math.floor(random() * 4)]!,
          material: { key: ["  S275 ", "s275", "cfrp"][Math.floor(random() * 3)]! },
        },
      }));
    } else if (roll < 0.94) {
      // Same measurements, keys in reverse insertion order: the numeric part
      // sums in the first argument's key order, so this is where argument
      // order and summation order can move the last bit.
      // Taken from a different candidate so the values differ as well.
      const other = base[Math.floor(random() * base.length)]!;
      out.push(clone(source, { realNumbers: Object.fromEntries(Object.entries(other.realNumbers).reverse()) }));
    } else {
      out.push(clone(source, { score: source.score, tested: { ...source.tested, completeness: 50, measured: ["beam", "column"] } }));
    }
  }
  return out;
};

const unscoredLeaderPool = (size: number, seed: number): ExplorerCandidate[] =>
  tieHeavyPool(size, seed).map((candidate, index) => ({ ...candidate, unscored: index % 2 === 0 ? true : candidate.unscored, score: index % 2 === 0 ? 0 : candidate.score }));

const ids = (candidates: ExplorerCandidate[]) => candidates.map((candidate) => candidate.id);

/** Same objects in the same order, not just equal-looking ones. */
const expectSameObjects = (actual: ExplorerCandidate[], expected: ExplorerCandidate[]) => {
  expect(ids(actual)).toEqual(ids(expected));
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < actual.length; i += 1) expect(actual[i]).toBe(expected[i]);
};

// ------------------------------------------------------------------ tests

describe("the optimised explorer ranking matches the reference copy of the old algorithm", () => {
  const pools = {
    "400 tie-heavy": tieHeavyPool(400, 11),
    "250 tie-heavy, other seed": tieHeavyPool(250, 97),
    "200 with unscored leaders": unscoredLeaderPool(200, 5),
  };

  it("plants real ties in the inputs", () => {
    // Guard on the fixture itself: without ties this file would prove much less.
    const pool = pools["400 tie-heavy"];
    const ranked = [...pool].sort(refCompareCandidates);
    let equalNeighbours = 0;
    for (let i = 1; i < ranked.length; i += 1) if (refCompareCandidates(ranked[i - 1]!, ranked[i]!) === 0) equalNeighbours += 1;
    let zeroDistances = 0;
    for (let i = 0; i < 120; i += 1) for (let j = i + 1; j < 120; j += 1) if (refCandidateDistance(pool[i]!, pool[j]!) === 0) zeroDistances += 1;
    const zeroOutsideSample = pool.filter((candidate) => candidate.id.includes("-dup")).length;
    expect(equalNeighbours).toBeGreaterThan(50);
    expect(zeroOutsideSample).toBeGreaterThan(100);
    expect(zeroDistances + equalNeighbours).toBeGreaterThan(50);
  });

  for (const [label, pool] of Object.entries(pools)) {
    describe(label, () => {
      const refRanked = [...pool].sort(refCompareCandidates);

      it("ranks in the same order, ties included", () => {
        expectSameObjects([...pool].sort(compareCandidates), refRanked);
        // The comparator itself agrees on every ordered pair from a sample spanning the pool.
        const sample = Array.from({ length: 120 }, (_, i) => pool[Math.floor((i * pool.length) / 120)]!);
        for (const a of sample) for (const b of sample) expect(compareCandidates(a, b)).toBe(refCompareCandidates(a, b));
      });

      it("measures every ordered pair to the last bit", () => {
        // Strided across the whole pool: the planted ties all sit after the base candidates.
        const stride = pool.length / 140;
        const sample = Array.from({ length: 140 }, (_, i) => pool[Math.floor(i * stride)]!);
        expect(sample.filter((candidate) => candidate.id.includes("-dup")).length).toBeGreaterThan(40);
        // Both forms: the direct candidateDistance, and the precomputed-feature
        // path selectDiverseSeeds uses, with features built once per candidate.
        const features = new Map(sample.map((candidate) => [candidate, distanceFeatures(candidate)]));
        let compared = 0;
        for (const a of sample) {
          for (const b of sample) {
            const expected = refCandidateDistance(a, b);
            const direct = candidateDistance(a, b);
            const viaFeatures = featureDistance(features.get(a)!, features.get(b)!);
            if (!Object.is(direct, expected) || !Object.is(viaFeatures, expected)) {
              throw new Error(`distance(${a.id}, ${b.id}): direct ${direct}, features ${viaFeatures}, reference ${expected}`);
            }
            compared += 1;
          }
        }
        expect(compared).toBe(140 * 140);
      });

      /*
       * The reference is the old O(n * keep^2) algorithm, re-tokenising on
       * every pair, so it is slow by design and the workload is budgeted:
       * every weight (including the clamped and defaulted ones) up to keep 13,
       * a representative set at keep 25, and keep 60 at the default weight on
       * the largest pool only.
       */
      const ALL_WEIGHTS = [0, 0.1, 0.5, 0.9, 1, Number.NaN, 7, -1, undefined];
      const weightsFor = (keep: number) => (keep <= 13 ? ALL_WEIGHTS : keep <= 25 ? [0.1, 0.9, undefined] : [undefined]);
      const keeps = label.startsWith("400") ? [1, 2, 3, 5, 8, 13, 25, 60] : [1, 2, 3, 5, 8, 13, 25];
      for (const keep of keeps) {
        it(`selects the same seeds, keep ${keep}, across diversity weights`, () => {
          for (const weight of weightsFor(keep)) {
            const actual = weight === undefined ? selectDiverseSeeds(refRanked, keep) : selectDiverseSeeds(refRanked, keep, weight);
            const expected = weight === undefined ? refSelectDiverseSeeds(refRanked, keep) : refSelectDiverseSeeds(refRanked, keep, weight);
            expectSameObjects(actual, expected);
          }
        });
      }
    });
  }

  it("agrees when every candidate is the same apart from its id", () => {
    const one = syntheticCandidates(1, 3)[0]!;
    const twins = Array.from({ length: 80 }, (_, index) => ({ ...one, id: `twin-${index}` }));
    for (const keep of [2, 5, 30, 79, 80, 500]) {
      expectSameObjects(selectDiverseSeeds(twins, keep), refSelectDiverseSeeds(twins, keep));
    }
    // With every objective tied, the first in ranked order wins each pick.
    expect(ids(selectDiverseSeeds(twins, 4))).toEqual(["twin-0", "twin-1", "twin-2", "twin-3"]);
  });

  it("agrees on fractional, zero and negative keep values and tiny pools", () => {
    const ranked = [...tieHeavyPool(60, 23)].sort(refCompareCandidates);
    for (const keep of [0, -3, 0.5, 1.9, 2.5, 59, 60, 61]) {
      expectSameObjects(selectDiverseSeeds(ranked, keep), refSelectDiverseSeeds(ranked, keep));
    }
    for (const size of [0, 1, 2, 3]) {
      expectSameObjects(selectDiverseSeeds(ranked.slice(0, size), 2), refSelectDiverseSeeds(ranked.slice(0, size), 2));
    }
  });

  it("leaves its inputs untouched", () => {
    const ranked = [...tieHeavyPool(150, 41)].sort(refCompareCandidates);
    const before = JSON.stringify(ranked);
    const order = ids(ranked);
    selectDiverseSeeds(ranked, 8);
    candidateDistance(ranked[0]!, ranked[1]!);
    expect(ids(ranked)).toEqual(order);
    expect(JSON.stringify(ranked)).toBe(before);
  });

  it("reflects a candidate changed between calls, so nothing is cached across them", () => {
    const [a, b] = syntheticCandidates(2, 13);
    const first = candidateDistance(a!, b!);
    const changed = { ...a!, title: b!.title, rationale: b!.rationale, smiles: b!.smiles, realNumbers: { ...b!.realNumbers } };
    expect(candidateDistance(changed, b!)).toBe(refCandidateDistance(changed, b!));
    expect(candidateDistance(changed, b!)).not.toBe(first);

    /*
     * Three candidates on one score, at full diversity weight: the second
     * seed is whichever is farther from the leader. Making the far one a
     * copy of the leader must flip the pick, on the very next call.
     */
    const [leader, far, near] = syntheticCandidates(3, 29).map((candidate, index) => ({ ...candidate, id: `c${index}`, score: 80, unscored: undefined }));
    const nearLeader = { ...near!, title: leader!.title, rationale: `${leader!.rationale} variant`, smiles: leader!.smiles, realNumbers: { ...leader!.realNumbers } };
    const pool = [leader!, far!, nearLeader];
    expect(ids(selectDiverseSeeds(pool, 2, 1))).toEqual(["c0", "c1"]);
    pool[1] = { ...far!, title: leader!.title, rationale: leader!.rationale, smiles: leader!.smiles, realNumbers: { ...leader!.realNumbers } };
    expect(ids(selectDiverseSeeds(pool, 2, 1))).toEqual(["c0", "c2"]);
    expectSameObjects(selectDiverseSeeds(pool, 2, 1), refSelectDiverseSeeds(pool, 2, 1));
  });
});

// ------------------------------------------------------------------ inputs aimed at gaps found in review

/*
 * A review mutated the optimised code and found three changes the pools above
 * did not notice: tokens no longer lower-cased in the feature path, a numeric
 * value missing on one side filled from the other, and the 1e-9 tolerance
 * dropped from the tie-break. The base fixtures always spell a word the same
 * way, always carry the same numeric keys, and never produce objectives that
 * close together. These inputs do.
 */

const caseVariants = (text: string): string[] => [
  text.toUpperCase(),
  text.toLowerCase(),
  text.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()),
];

/** Candidates that differ from another only in letter case, or only in which numeric keys they carry. */
const caseAndKeyPool = (seed: number): ExplorerCandidate[] => {
  const base = syntheticCandidates(40, seed);
  const out: ExplorerCandidate[] = [...base];
  base.forEach((source, index) => {
    caseVariants(source.title).forEach((title, variant) => {
      const rationale = caseVariants(source.rationale)[variant]!;
      out.push({ ...source, id: `${source.id}-case${variant}`, title, rationale, realNumbers: { ...source.realNumbers }, tested: { ...source.tested } });
    });
    const { safetyFactor: _dropped, ...withoutSafety } = source.realNumbers;
    out.push({ ...source, id: `${source.id}-nokey`, realNumbers: withoutSafety, tested: { ...source.tested } });
    out.push({ ...source, id: `${source.id}-extrakey`, realNumbers: { ...source.realNumbers, [`onlyHere${index % 3}`]: (index + 1) * 1.5 }, tested: { ...source.tested } });
  });
  return out;
};

/**
 * Groups of identical twins whose scores rise by 1e-8 in ranked order, so
 * their objectives sit within 1e-9 of each other. The tolerance keeps the
 * first twin of a group; a strict comparison would take the last.
 * selectDiverseSeeds takes `ranked` as given, so the order here is the test.
 */
const nearTiePool = (): ExplorerCandidate[] => {
  const base = syntheticCandidates(12, 71);
  const leader: ExplorerCandidate = { ...base[0]!, id: "leader", score: 100, unscored: undefined, title: "leader design", rationale: "unrelated reference shape" };
  const out: ExplorerCandidate[] = [leader];
  for (let group = 1; group < base.length; group += 1) {
    const source = base[group]!;
    for (let twin = 0; twin < 3; twin += 1) {
      out.push({
        ...source,
        id: `g${group}-t${twin}`,
        score: 90 - group * 3 + twin * 1e-8,
        unscored: undefined,
        title: `group${group} variant design`,
        rationale: `family${group} specific mechanism`,
        realNumbers: { ...source.realNumbers },
        tested: { ...source.tested },
      });
    }
  }
  return out;
};

describe("inputs aimed at the gaps a review found", () => {
  const casePool = caseAndKeyPool(17);
  const nearTies = nearTiePool();

  it("plants case-only pairs, one-sided numeric keys and sub-1e-9 near-ties", () => {
    const caseOnly = casePool.filter((candidate) => candidate.id.includes("-case"));
    expect(caseOnly.some((candidate) => candidate.title !== candidate.title.toLowerCase())).toBe(true);
    expect(caseOnly.some((candidate) => candidate.title === candidate.title.toLowerCase())).toBe(true);
    expect(casePool.some((candidate) => candidate.id.endsWith("-nokey") && !("safetyFactor" in candidate.realNumbers))).toBe(true);
    expect(casePool.some((candidate) => Object.keys(candidate.realNumbers).some((key) => key.startsWith("onlyHere")))).toBe(true);
    const [first, second] = [nearTies[1]!, nearTies[2]!];
    expect(second.score).toBeGreaterThan(first.score);
    expect(second.score - first.score).toBeLessThan(1e-7);
    // The reference takes the first twin of whichever group wins the pick.
    const [, secondPick] = ids(refSelectDiverseSeeds(nearTies, 2, 0.5));
    expect(secondPick).toMatch(/^g\d+-t0$/);
  });

  it("measures case-only and one-sided-key pairs to the last bit, direct and via features", () => {
    const features = new Map(casePool.map((candidate) => [candidate, distanceFeatures(candidate)]));
    let compared = 0;
    for (const a of casePool) {
      for (const b of casePool) {
        const expected = refCandidateDistance(a, b);
        const direct = candidateDistance(a, b);
        const viaFeatures = featureDistance(features.get(a)!, features.get(b)!);
        if (!Object.is(direct, expected) || !Object.is(viaFeatures, expected)) {
          throw new Error(`distance(${a.id}, ${b.id}): direct ${direct}, features ${viaFeatures}, reference ${expected}`);
        }
        compared += 1;
      }
    }
    expect(compared).toBe(casePool.length * casePool.length);
  });

  for (const keep of [2, 3, 5, 8, 13, 25]) {
    it(`selects the same seeds from case-only and one-sided-key candidates, keep ${keep}`, () => {
      const ranked = [...casePool].sort(refCompareCandidates);
      for (const weight of [0.1, 0.5, 1, undefined]) {
        const actual = weight === undefined ? selectDiverseSeeds(ranked, keep) : selectDiverseSeeds(ranked, keep, weight);
        const expected = weight === undefined ? refSelectDiverseSeeds(ranked, keep) : refSelectDiverseSeeds(ranked, keep, weight);
        expectSameObjects(actual, expected);
      }
    });
  }

  for (const keep of [2, 3, 5, 8, 11]) {
    it(`keeps the first of near-tied twins, keep ${keep}`, () => {
      for (const weight of [0.5, 1, undefined]) {
        const actual = weight === undefined ? selectDiverseSeeds(nearTies, keep) : selectDiverseSeeds(nearTies, keep, weight);
        const expected = weight === undefined ? refSelectDiverseSeeds(nearTies, keep) : refSelectDiverseSeeds(nearTies, keep, weight);
        expectSameObjects(actual, expected);
        // The tolerance means no twin is chosen before an earlier twin of its own group.
        const chosen = ids(actual);
        for (const id of chosen.slice(1)) {
          const [, group, twin] = id.match(/^g(\d+)-t(\d+)$/)!;
          for (let earlier = 0; earlier < Number(twin); earlier += 1) {
            expect(chosen.indexOf(`g${group}-t${earlier}`)).toBeGreaterThan(-1);
            expect(chosen.indexOf(`g${group}-t${earlier}`)).toBeLessThan(chosen.indexOf(id));
          }
        }
      }
    });
  }
});
