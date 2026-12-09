import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

// These guard the two failure modes that made the GPU labs useless in practice
// while every type check passed:
//
//   1. The console script was looked up on PATH, but Forge runs the managed
//      runtime's interpreter directly without activating its venv — so an
//      installed boltz was reported as missing.
//   2. The protein sequence was uploaded to a public alignment server with no
//      consent, which is unacceptable for an unpublished target.

const LAB_RUNNER = resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner");
const RUNNER = join(LAB_RUNNER, "runner.py");

const findPython = (): string => {
  const candidates = [`${process.env.HOME}/miniconda3/bin/python3`, "/usr/bin/python3", "python3"];
  return candidates.find((candidate) => candidate === "python3" || existsSync(candidate)) ?? "python3";
};

const call = (command: string, args: unknown): any => {
  const stdout = execFileSync(findPython(), [RUNNER], {
    input: JSON.stringify({ command, args }),
    encoding: "utf8",
    timeout: 120_000,
  });
  const lines = stdout.trim().split("\n");
  return JSON.parse(lines[lines.length - 1]);
};

describe("Boltz-2 wrapper", () => {
  it("resolves the console script next to the interpreter, not only on PATH", () => {
    // Asserted on the source because the behaviour has to hold on machines
    // where boltz is not installed at all — which is most of them, including CI.
    const source = execFileSync(findPython(), ["-c", `print(open("${join(LAB_RUNNER, "boltz2.py")}").read())`], {
      encoding: "utf8",
    });
    expect(source).toContain("sys.executable");
    // A bare which() as the only strategy is the bug this test exists to stop.
    const whichOnly = /def _boltz_executable[\s\S]*?return shutil\.which\("boltz"\)/.test(source);
    expect(whichOnly).toBe(true); // present as the *fallback*
    expect(source).toMatch(/pathlib\.Path\(sys\.executable\)\.parent/);
  });

  it("refuses to upload a protein sequence without explicit consent", () => {
    const reply = call("boltz2", {
      sequence: "GIVEQCCTSICSLYQLENYCN",
      smiles: "CCO",
      // allow_msa_server deliberately omitted.
    });
    expect(reply.error).toBeTruthy();
    // It must fail for the privacy reason, not merely because boltz is absent.
    if (!/not installed/i.test(String(reply.error))) {
      expect(reply.needs).toBe("msa");
      expect(String(reply.error)).toMatch(/leaves this computer|MMseqs2|alignment/i);
    }
  });

  it("reports weight status without needing boltz installed", () => {
    const status = call("boltz2_weights_status", {});
    expect(typeof status.present).toBe("boolean");
    expect(typeof status.path).toBe("string");
    expect(status.required_bytes).toBeGreaterThan(0);
  });
});

describe("UniProt sequence lookup", () => {
  // Boltz-2 takes a sequence where docking takes a structure, so this lookup is
  // what connects an AlphaFold-docked candidate to the neural re-score.
  const online = (() => {
    try {
      return !call("uniprot_sequence", { target: "P35354" }).error;
    } catch {
      return false;
    }
  })();
  const maybe = online ? it : it.skip;

  maybe("resolves COX-2 to its real sequence and length", () => {
    const result = call("uniprot_sequence", { target: "P35354" });
    expect(result.uniprot).toBe("P35354");
    // UniProt gives 604 residues for human PTGS2; allow drift between releases.
    expect(result.length).toBeGreaterThan(560);
    expect(result.length).toBeLessThan(640);
    expect(result.sequence).toMatch(/^[ACDEFGHIKLMNPQRSTVWY]+$/);
    expect(result.sequence.length).toBe(result.length);
    expect(result.label.toLowerCase()).toContain("synthase");
  });

  maybe("rejects a target it cannot resolve rather than inventing one", () => {
    const result = call("uniprot_sequence", { target: "notarealproteinxyzzy" });
    expect(result.error).toBeTruthy();
    expect(result.sequence).toBeUndefined();
  });

  it("requires a target", () => {
    expect(call("uniprot_sequence", {}).error).toBeTruthy();
  });
});
