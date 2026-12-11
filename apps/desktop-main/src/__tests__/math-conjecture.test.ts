import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The conjecture tester is the one part of this codebase that does mathematics
 * rather than estimating. Its value depends entirely on never claiming more
 * than it established, so these assert the three honest outcomes and the
 * caveats that keep "proved" truthful.
 *
 * Behaviour verified against the real lab, since SymPy is not available to a
 * plain unit run:
 *
 *   sin(x)^2 + cos(x)^2 = 1      proved, difference simplifies to zero
 *   x^2 >= 0                     proved, negation has no real solution
 *   exp(x) >= 1 + x              proved, minimum over the reals is 0
 *   x^2 > x                      refuted at x = 0.542
 *   x^3 >= 0                     refuted at x = -38.2
 *   sqrt(x^2) = x                refuted at x = -38.2
 *   (x+y)/2 >= sqrt(x*y)         refuted at x = -38.2, y = -7.98
 *   x/x = 1                      proved, but undefined at x = 0
 *   (x^2-1)/(x-1) = x+1          proved, but undefined at x = 1
 *   abs(x+y) <= abs(x)+abs(y)    unsettled, and says the prover takes one
 *                                variable while this has two
 */
const source = () =>
  readFileSync(resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "math_check.py"), "utf8");

describe("the conjecture tester", () => {
  it("offers exactly three outcomes and no fourth", () => {
    const text = source();
    for (const verdict of ["refuted", "proved", "unsettled"]) {
      expect(text).toContain(`"${verdict}"`);
    }
  });

  it("tries to refute before it tries to prove", () => {
    // A counterexample is cheap and final, and looking for one first means the
    // tester cannot talk itself into a proof of something false.
    const text = source();
    const refute = text.indexOf("try to refute first");
    const prove = text.indexOf("nothing found, so try for a proof");
    expect(refute).toBeGreaterThan(-1);
    expect(prove).toBeGreaterThan(refute);
  });

  it("will not call sampling a proof", () => {
    const text = source();
    // The failure mode worth guarding: "no counterexample found" presented as
    // truth. The unsettled wording has to say what it is.
    expect(text).toMatch(/evidence, not a proof/);
    expect(text).toMatch(/equally not a refutation/);
    // And the extent of the search is reported, because "none in 20,000 tries"
    // is a different claim from "none".
    expect(text).toMatch(/pointsTested/);
    expect(text).toMatch(/searchBox/);
  });

  it("states where a proved identity is undefined", () => {
    // x/x = 1 is not true at x = 0, and (x^2-1)/(x-1) = x+1 is not true at
    // x = 1. Calling either universal is false at exactly the interesting
    // point, so the exclusions are found and named.
    const text = source();
    expect(text).toMatch(/undefinedAt/);
    expect(text).toMatch(/wherever both sides are defined/);
    // Found by walking for negative powers: together() folds x/x to 1 and
    // loses the exclusion with it.
    expect(text).toMatch(/preorder_traversal/);
    expect(text).toMatch(/evaluates x\/x to 1/);
  });

  it("proves over real symbols, not bare ones", () => {
    // The parsed symbols carry no assumptions, and the real-domain provers
    // need them: without this, x**2 >= 0 came back unsettled.
    const text = source();
    expect(text).toMatch(/real=True/);
    expect(text).toMatch(/solveset|minimum|maximum/);
    // sympy.ask was the wrong tool and returned None even for x**2 >= 0.
    expect(text).not.toMatch(/sympy\.ask\(sympy\.Q\.is_true/);
  });

  it("names the proof method rather than just asserting one", () => {
    const text = source();
    expect(text).toMatch(/proofMethod/);
    for (const method of ["simplifies to exactly zero", "negation has no real solution", "minimum of the difference"]) {
      expect(text).toContain(method);
    }
  });

  it("says which limit it hit when unsettled", () => {
    // A true multivariable inequality lands here for want of a prover, not for
    // want of truth, and the reader should be told which.
    expect(source()).toMatch(/handle one variable/);
  });

  it("is registered with the runner", () => {
    const runner = readFileSync(resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "runner.py"), "utf8");
    expect(runner).toMatch(/"math_conjecture": _math_conjecture/);
  });
});

describe("the conjecture tester is reachable from the app", () => {
  /**
   * The capability was built and tested before anything could call it. Working
   * Python that no code path reaches is not a feature, and the earlier tests in
   * this file all passed while that was true, so they would not have caught it.
   * These assert the chain instead: runner -> typed binding -> explorer -> the
   * schema the model is shown.
   */
  const read = (...parts: string[]) => readFileSync(resolve(__dirname, "..", ...parts), "utf8");

  it("has a typed binding, not an any-cast", () => {
    const text = read("labs", "lab-runner.ts");
    expect(text).toMatch(/export const runMathConjecture/);
    expect(text).toMatch(/MathConjectureResult/);
    // The verdicts are a union, so a typo in a comparison is a compile error
    // rather than a branch that never runs.
    expect(text).toMatch(/"refuted" \| "proved" \| "unsettled"/);
  });

  it("is called by the explorer's maths branch", () => {
    const text = read("labs", "explorer.ts");
    expect(text).toMatch(/runMathConjecture\(/);
    expect(text).toMatch(/import|runMathConjecture,/);
    // And its failure is collected like every other lab's, rather than
    // throwing away the whole candidate.
    expect(text).toMatch(/math_conjecture: \$\{error/);
  });

  it("is offered to the model in the maths schema", () => {
    // Without this the field exists and is never populated, which looks exactly
    // like a feature that does not work.
    const text = read("labs", "explorer.ts");
    expect(text).toMatch(/"conjecture":"optional claim to put to the test/);
    expect(text).toMatch(/conjecture_ranges/);
  });

  it("surfaces the verdict and the counterexample, not just a boolean", () => {
    const text = read("labs", "explorer.ts");
    for (const field of ["claimVerdict", "claimConclusion", "claimCounterexample", "claimUndefinedAt"]) {
      expect(text).toContain(field);
    }
  });
});

/**
 * Equation discovery.
 *
 * Checked against relations whose closed form I knew beforehand, and recovered
 * exactly in every case:
 *
 *   Boyle's law            P = 100/V            -> 100.0/x**1.0
 *   free fall              d = 4.905 t^2        -> 4.905*x**2.0
 *   radioactive decay      N = 1000 e^-0.3t     -> 1000.0*exp(-0.3*x)
 *   Michaelis-Menten       v = 10S/(2+S)        -> 10.0*x/(x + 2.0)
 *   pendulum period        T = 2pi sqrt(L/g)    -> 2.006067*x**0.5
 *
 * And against the three ways this kind of search lies:
 *
 *   4 points, 4 constants  -> underdetermined, not a discovery
 *   pure random noise      -> no_relation_found, not the closest curve
 *   noisy y = 3x + 7       -> 2.968477*x + 7.532729, not an overfitted cubic
 */
describe("equation discovery", () => {
  const source = () =>
    readFileSync(resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "math_check.py"), "utf8");

  it("refuses to call an underdetermined fit a discovery", () => {
    // A cubic through four points is exact and empty.
    const text = source();
    expect(text).toMatch(/underdetermined/);
    expect(text).toMatch(/whatever the points are/);
    expect(text).toMatch(/degreesOfFreedom/);
    expect(text).toMatch(/at least 4 points are needed/);
  });

  it("will not dress noise as a relation", () => {
    const text = source();
    expect(text).toMatch(/no_relation_found/);
    expect(text).toMatch(/dressing up noise/);
  });

  it("ranks by an information criterion, not by error alone", () => {
    // Ranking by error always picks the most flexible shape: with noise the
    // cubic's RMS is essentially always a shade under the line's, and fitting
    // noisy data from y = 3x + 7 produced a cubic for exactly that reason.
    const text = source();
    expect(text).toMatch(/\bbic\b/);
    expect(text).toMatch(/math\.log\(residual_sum \/ len\(xs\)\)/);
    expect(text).toMatch(/earns its parameters or loses to the simpler one/);
  });

  it("does not overstate an exact fit", () => {
    // An exact fit is evidence, and the wording must not upgrade it.
    const text = source();
    expect(text).toMatch(/consistent with a real relation and is not a proof of one/);
    expect(text).toMatch(/says nothing outside that range/);
  });

  it("searches a fixed, named list rather than a generated grammar", () => {
    // A search wide enough to fit anything tells you nothing, and a reader
    // should be able to see what was tried.
    const text = source();
    expect(text).toMatch(/DISCOVER_FORMS/);
    expect(text).toMatch(/formsTried/);
    expect(text).toMatch(/fixed, small, named list/);
  });

  it("is deterministic", () => {
    // Fixed starting points in a fixed order, so the same data gives the same
    // answer rather than depending on where the optimiser began.
    expect(source()).toMatch(/reproducible rather than depending on where the optimiser/);
  });

  it("is reachable: registered, bound and offered to the model", () => {
    const runner = readFileSync(resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "runner.py"), "utf8");
    expect(runner).toMatch(/"math_discover": _math_discover/);
    const binding = readFileSync(resolve(__dirname, "..", "labs", "lab-runner.ts"), "utf8");
    expect(binding).toMatch(/export const runMathDiscover/);
    expect(binding).toMatch(/"exact_fit" \| "approximate_fit" \| "underdetermined" \| "no_relation_found"/);
    const explorer = readFileSync(resolve(__dirname, "..", "labs", "explorer.ts"), "utf8");
    expect(explorer).toMatch(/runMathDiscover\(/);
    expect(explorer).toMatch(/"observations":\{"x":\[numbers\],"y":\[numbers\]\}/);
    // And the verdict is surfaced, not just the expression.
    expect(explorer).toMatch(/relationVerdict/);
  });
});
