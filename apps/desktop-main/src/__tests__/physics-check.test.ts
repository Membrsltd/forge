import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The dimensional check is the physics lab's whole claim: it is what catches a
 * formula the AI wrote wrongly. A real analysis of a battery-free doorbell came
 * back with its review stage reporting that "the physics sanity checks in the
 * analysis are broken (dimension mismatches and 'off by undefined×'), so the
 * energy and range claims were not actually verified" — and it was right on
 * both counts.
 *
 * These assert the source of both fixes, since running SymPy needs the Python
 * lab and these have to hold in a plain unit run too.
 */
const physicsSource = () =>
  readFileSync(resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "physics_check.py"), "utf8");
const agentSource = () => readFileSync(resolve(__dirname, "..", "labs", "agent.ts"), "utf8");

describe("physics check reporting", () => {
  it("compares dimensions by base units, not by their names", () => {
    const src = physicsSource();
    // force x length and energy are the same dimension. Subtracting the
    // sympified *strings* treats "force", "length" and "energy" as unrelated
    // symbols and returns a mismatch on wording alone, failing correct
    // formulas: force x length vs energy, force/area vs pressure, energy/time
    // vs power.
    expect(src).toMatch(/dimsys_SI\.get_dimensional_dependencies/);
    expect(src).toContain("from sympy.physics.units.systems.si import dimsys_SI");
    // The old string-subtraction comparison must be gone.
    expect(src).not.toMatch(/sympy\.sympify\(str\(dim\)\)\s*-\s*sympy\.sympify\(str\(target_dim\)\)/);
  });

  it("reports a plain number alongside SymPy's own rendering", () => {
    const src = physicsSource();
    // str() of a SymPy quantity can be an unevaluated fraction: 10 N over 4 mm
    // renders as "kilogram*meter**2/(25*second**2)", which is 0.04 J but reads
    // as noise. The report needs a number it can print.
    expect(src).toMatch(/result\["si_magnitude"\]/);
    expect(src).toMatch(/result\["si_unit"\]/);
  });

  it("says when there was no target instead of leaving it absent", () => {
    const src = physicsSource();
    // With no target the comparison fields were never set, so a consumer read
    // undefined and could not tell "nothing to compare" from "failed".
    expect(src).toMatch(/result\["target_provided"\]/);
  });

  it("never prints an undefined ratio as a deviation", () => {
    const src = agentSource();
    // The verdict chain ended in `off by ${ratio}×`, reached whenever the AI
    // supplied no target, printing the literal "off by undefined×" into the
    // text the review stage reads.
    expect(src).toMatch(/no target supplied/);
    expect(src).toMatch(/Number\.isFinite\(ratio\)/);
    // The unguarded interpolation must not come back.
    expect(src).not.toMatch(/off by \$\{check\.ratioActualOverTarget\}/);
  });
});
