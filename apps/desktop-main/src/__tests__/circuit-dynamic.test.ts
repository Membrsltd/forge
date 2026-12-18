import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

// AC and transient analysis are checked against circuits with closed-form
// answers, because "it returned numbers" is worthless if the numbers are wrong.
// A feasibility tool that quietly reports the wrong corner frequency is more
// dangerous than one that reports nothing.

const LAB_RUNNER = resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner");
const RUNNER = join(LAB_RUNNER, "runner.py");

const findPython = (): string => {
  // FORGE_PYTHON first, as guessPython() does: CI installs numpy into the
  // interpreter it names, and /usr/bin/python3 there has none.
  const candidates = [
    ...(process.env.FORGE_PYTHON ? [process.env.FORGE_PYTHON] : []),
    `${process.env.HOME}/miniconda3/bin/python3`,
    "/usr/bin/python3",
    "python3",
  ];
  return candidates.find((candidate) => candidate === "python3" || existsSync(candidate)) ?? "python3";
};

/**
 * Mirrors runOneShot in lab-runner.ts: the Python runner reports a rejected
 * input as {"error": ...} on stdout with a zero exit code, and the TypeScript
 * layer turns that into a thrown Error. Tests must see the same shape, or a
 * validation failure would read as a silent pass here.
 */
const call = (command: string, args: unknown): any => {
  const stdout = execFileSync(findPython(), [RUNNER], {
    input: JSON.stringify({ command, args }),
    encoding: "utf8",
    timeout: 120_000,
  });
  const lines = stdout.trim().split("\n");
  const reply = JSON.parse(lines[lines.length - 1]);
  if (reply && reply.error) throw new Error(String(reply.error));
  return reply;
};

const hasNumpy = (() => {
  try {
    return call("probe", {}).can_circuit_ac_tran === true;
  } catch {
    return false;
  }
})();

// These ran only when numpy was found, and were skipped (not failed) when it
// was missing. They now always run, and the test below says what is missing,
// so a machine without numpy fails loudly rather than passing with less.
describe("the circuit simulator's Python", () => {
  it("has numpy, which the AC and transient analyses need", () => {
    expect({ python: findPython(), canRunAcAndTransient: hasNumpy }).toEqual({
      python: findPython(),
      canRunAcAndTransient: true,
    });
  });
});

describe("AC analysis", () => {
  // R = 1k, C = 159.1549 nF places the corner at exactly 1 kHz:
  //   fc = 1 / (2 * pi * R * C)
  const lowPass = [
    { kind: "V", name: "V1", nodes: ["in", "0"], value: 0, ac: 1.0 },
    { kind: "R", name: "R1", nodes: ["in", "out"], value: 1000 },
    { kind: "C", name: "C1", nodes: ["out", "0"], value: 159.1549e-9 },
  ];

  it("finds the -3 dB corner of an RC low-pass within 1%", () => {
    const result = call("circuit_dynamic", {
      netlist: lowPass,
      analysis: { type: "ac", sweep: "dec", f_start: 10, f_stop: 100_000, points_per_decade: 100 },
      measure_nodes: ["out"],
    });
    const corner = result.summary.out.minus_3dB.frequency_Hz;
    expect(corner).toBeGreaterThan(990);
    expect(corner).toBeLessThan(1010);
    expect(result.summary.out.shape).toBe("low-pass");
  });

  it("passes DC through and attenuates high frequency, as a low-pass must", () => {
    const result = call("circuit_dynamic", {
      netlist: lowPass,
      analysis: { type: "ac", sweep: "dec", f_start: 1, f_stop: 1_000_000, points_per_decade: 20 },
      measure_nodes: ["out"],
    });
    // Well below the corner the output tracks the input: 0 dB.
    expect(result.summary.out.dB_at_f_start).toBeGreaterThan(-0.1);
    // Three decades above it, a single pole has fallen ~60 dB.
    expect(result.summary.out.dB_at_f_stop).toBeLessThan(-50);
  });

  it("puts an RC high-pass corner at the same frequency as its low-pass twin", () => {
    const result = call("circuit_dynamic", {
      netlist: [
        { kind: "V", name: "V1", nodes: ["in", "0"], value: 0, ac: 1.0 },
        { kind: "C", name: "C1", nodes: ["in", "out"], value: 159.1549e-9 },
        { kind: "R", name: "R1", nodes: ["out", "0"], value: 1000 },
      ],
      analysis: { type: "ac", sweep: "dec", f_start: 10, f_stop: 100_000, points_per_decade: 100 },
      measure_nodes: ["out"],
    });
    expect(result.summary.out.minus_3dB.frequency_Hz).toBeGreaterThan(990);
    expect(result.summary.out.minus_3dB.frequency_Hz).toBeLessThan(1010);
    expect(result.summary.out.shape).toBe("high-pass");
  });

  it("peaks a series RLC at its damped resonance, not the undamped one", () => {
    // L = 1 mH, C = 1 uF, R = 10 ohm.
    //   f0 = 1 / (2*pi*sqrt(LC))          = 5032.9 Hz  (undamped)
    //   Q  = sqrt(L/C) / R                = 3.162
    //   the peak of V across C sits at f0 * sqrt(1 - 1/(2Q^2)) = 4905 Hz
    const result = call("circuit_dynamic", {
      netlist: [
        { kind: "V", name: "V1", nodes: ["in", "0"], value: 0, ac: 1.0 },
        { kind: "R", name: "R1", nodes: ["in", "a"], value: 10 },
        { kind: "L", name: "L1", nodes: ["a", "out"], value: 1e-3 },
        { kind: "C", name: "C1", nodes: ["out", "0"], value: 1e-6 },
      ],
      analysis: { type: "ac", sweep: "dec", f_start: 100, f_stop: 1_000_000, points_per_decade: 300 },
      measure_nodes: ["out"],
    });
    const db: number[] = result.nodes.out.dB;
    const freqs: number[] = result.frequencies_Hz;
    const peakAt = freqs[db.indexOf(Math.max(...db))];
    expect(peakAt).toBeGreaterThan(4800);
    expect(peakAt).toBeLessThan(5010);
    // Q > 1/sqrt(2), so the resonance genuinely amplifies.
    expect(result.summary.out.max_dB).toBeGreaterThan(5);
  });

  it("refuses an AC run with no ac source rather than returning a flat zero", () => {
    expect(() =>
      call("circuit_dynamic", {
        netlist: [
          { kind: "V", name: "V1", nodes: ["in", "0"], value: 5 },
          { kind: "R", name: "R1", nodes: ["in", "0"], value: 1000 },
        ],
        analysis: { type: "ac", f_start: 10, f_stop: 1000 },
        measure_nodes: ["in"],
      })
    ).toThrow();
  });
});

describe("transient analysis", () => {
  const rcStep = [
    { kind: "V", name: "V1", nodes: ["in", "0"], value: 5, wave: { type: "step", low: 0, high: 5, at: 0 } },
    { kind: "R", name: "R1", nodes: ["in", "out"], value: 1000 },
    { kind: "C", name: "C1", nodes: ["out", "0"], value: 1e-6 },
  ];

  // tau = RC = 1 ms. v(t) = V * (1 - exp(-t/tau))
  const sampleAt = (times: number[], values: number[], target: number) => {
    let best = 0;
    for (let index = 1; index < times.length; index += 1) {
      if (Math.abs(times[index] - target) < Math.abs(times[best] - target)) best = index;
    }
    return values[best];
  };

  it.each([["backward_euler"], ["trapezoidal"]])("tracks the RC charging curve with %s", (method) => {
    const result = call("circuit_dynamic", {
      netlist: rcStep,
      analysis: { type: "tran", step_s: 1e-6, stop_s: 5e-3, method, use_initial_conditions: true },
      measure_nodes: ["out"],
    });
    const times: number[] = result.time_s;
    const values: number[] = result.nodes.out;
    // One time constant: 63.21% of the final value.
    expect(sampleAt(times, values, 1e-3)).toBeCloseTo(5 * 0.632121, 1);
    // Three: 95.02%.
    expect(sampleAt(times, values, 3e-3)).toBeCloseTo(5 * 0.950213, 1);
    // A cold start must actually start cold, not at the rail.
    expect(values[0]).toBeLessThan(0.05);
  });

  it("starts at the DC operating point when initial conditions are not forced", () => {
    const result = call("circuit_dynamic", {
      netlist: rcStep,
      analysis: { type: "tran", step_s: 1e-5, stop_s: 1e-3 },
      measure_nodes: ["out"],
    });
    // The circuit has been sitting powered, so the capacitor is already charged.
    expect(result.nodes.out[0]).toBeCloseTo(5, 3);
  });

  it("reproduces a resistive divider exactly, with no reactive error", () => {
    const result = call("circuit_dynamic", {
      netlist: [
        { kind: "V", name: "V1", nodes: ["in", "0"], value: 9 },
        { kind: "R", name: "R1", nodes: ["in", "out"], value: 2000 },
        { kind: "R", name: "R2", nodes: ["out", "0"], value: 1000 },
      ],
      analysis: { type: "tran", step_s: 1e-5, stop_s: 1e-4 },
      measure_nodes: ["out"],
    });
    // 9 V * 1k / 3k = 3 V, at every instant.
    expect(result.summary.out.max).toBeCloseTo(3, 6);
    expect(result.summary.out.min).toBeCloseTo(3, 6);
  });

  it("measures the ripple of a sine riding on a DC offset", () => {
    const result = call("circuit_dynamic", {
      netlist: [
        { kind: "V", name: "V1", nodes: ["out", "0"], value: 0, wave: { type: "sine", amplitude: 2, freq: 1000, offset: 5 } },
        { kind: "R", name: "R1", nodes: ["out", "0"], value: 1000 },
      ],
      // 50 steps per cycle over 5 cycles resolves the peaks well.
      analysis: { type: "tran", step_s: 2e-5, stop_s: 5e-3, use_initial_conditions: true },
      measure_nodes: ["out"],
    });
    expect(result.summary.out.max).toBeCloseTo(7, 1);
    expect(result.summary.out.min).toBeCloseTo(3, 1);
    expect(result.summary.out.peak_to_peak).toBeCloseTo(4, 1);
  });

  it("rejects a step count that would hang the app", () => {
    expect(() =>
      call("circuit_dynamic", {
        netlist: rcStep,
        analysis: { type: "tran", step_s: 1e-12, stop_s: 1 },
        measure_nodes: ["out"],
      })
    ).toThrow();
  });

  it("rejects an unknown waveform instead of silently flatlining", () => {
    expect(() =>
      call("circuit_dynamic", {
        netlist: [
          { kind: "V", name: "V1", nodes: ["out", "0"], value: 1, wave: { type: "sawtooth", amplitude: 1 } },
          { kind: "R", name: "R1", nodes: ["out", "0"], value: 1000 },
        ],
        analysis: { type: "tran", step_s: 1e-5, stop_s: 1e-4 },
        measure_nodes: ["out"],
      })
    ).toThrow();
  });
});
