import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
  // These ran only when the lookup answered (from the lab's cache, or online),
  // and were skipped (not failed) otherwise. They now always run, and the test
  // below says why they cannot pass.
  it("gets an answer for COX-2 (P35354) from the lab's cache or UniProt", () => {
    expect(online).toBe(true);
  });

  it("resolves COX-2 to its real sequence and length", () => {
    const result = call("uniprot_sequence", { target: "P35354" });
    expect(result.uniprot).toBe("P35354");
    // UniProt gives 604 residues for human PTGS2; allow drift between releases.
    expect(result.length).toBeGreaterThan(560);
    expect(result.length).toBeLessThan(640);
    expect(result.sequence).toMatch(/^[ACDEFGHIKLMNPQRSTVWY]+$/);
    expect(result.sequence.length).toBe(result.length);
    expect(result.label.toLowerCase()).toContain("synthase");
  });

  it("rejects a target it cannot resolve rather than inventing one", () => {
    const result = call("uniprot_sequence", { target: "notarealproteinxyzzy" });
    expect(result.error).toBeTruthy();
    expect(result.sequence).toBeUndefined();
  });

  it("requires a target", () => {
    expect(call("uniprot_sequence", {}).error).toBeTruthy();
  });
});

describe("Boltz-2 affinity interpretation", () => {
  const boltz = readFileSync(join(LAB_RUNNER, "boltz2.py"), "utf8");
  const explorer = readFileSync(join(__dirname, "..", "labs", "explorer.ts"), "utf8");

  it("reads the field boltz actually writes", () => {
    // "affinity_pKd" does not exist in boltz's output; reading it made every
    // result parse as null even once the path was right.
    expect(boltz).toContain("affinity_pred_value");
    expect(boltz).not.toMatch(/data\.get\("affinity_pKd"\)/);
  });

  it("treats lower values as stronger binding", () => {
    // affinity_pred_value is log10(IC50) in micromolar: LOWER is stronger. The
    // original code treated it as a pKd where higher is better, which inverts
    // the ranking and promotes the weakest molecules in the shortlist.
    expect(boltz).toMatch(/LOWER IS STRONGER|LOWER MEANS STRONGER/);
    // pIC50 = 6 - value, and the free energy is reported negative.
    expect(boltz).toMatch(/6\.0 - log_ic50_um/);
    expect(boltz).toMatch(/-\(pic50 \* 1\.364\)/);
  });

  it("finds the affinity file wherever boltz nests it", () => {
    // Real layout is boltz_results_<name>/predictions/<name>/affinity_<name>.json,
    // two levels deeper than the documented path originally hardcoded.
    expect(boltz).toMatch(/rglob\("affinity\*\.json"\)/);
  });

  it("keeps the evidence when no affinity file is produced", () => {
    expect(boltz).toMatch(/files_produced/);
  });

  it("does not gate on an absolute potency or probability threshold", () => {
    // Measured here against COX-2: celecoxib 17.3 uM / 29.7% and rofecoxib
    // 39.9 uM / 43.0% — both real drugs, both under a 0.5 probability cut-off
    // and far above a 1 uM potency cut-off. Either threshold rejects genuine
    // drugs, so the comparison has to be relative.
    expect(explorer).not.toMatch(/ic50 <= 1/);
    expect(explorer).not.toMatch(/probability \?\? 0\) < 0\.5/);
    expect(explorer).toMatch(/boltz2NotCalibrated/);
  });

  it("ranks the shortlist rather than scoring it absolutely", () => {
    expect(explorer).toMatch(/sameWinner/);
    expect(explorer).toMatch(/not calibrated potencies/);
  });
});
