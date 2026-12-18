import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { installHint, labRequirementsPath } from "../labs/lab-runner.js";

/*
 * The list of science tools has to travel with the build.
 *
 * It did not. The chemistry packages were pinned only in the test
 * requirements, which end users never see, so an installed Forge reported
 * "RDKit is not installed" and offered no list of what to install — against a
 * lab that had been tested against particular versions all along.
 *
 * electron-builder copies tools/lab-runner and unpacks it from the asar, so
 * the manifest sits on disk beside the runner it describes. These tests guard
 * that it is there and that the app can quote it.
 */
describe("the dependency list a build ships with", () => {
  it("sits beside the runner, where the packaged app can read it", () => {
    const found = labRequirementsPath();
    expect(found).not.toBeNull();
    expect(path.basename(found!)).toBe("requirements.txt");
    expect(fs.existsSync(found!)).toBe(true);
  });

  it("pins the packages the lab is judged on", () => {
    const contents = fs.readFileSync(labRequirementsPath()!, "utf8");
    // Exact pins, so the lab a user installs is the lab that was tested.
    for (const pin of ["numpy==", "scipy==", "rdkit==", "crem==", "scikit-learn=="]) {
      expect(contents).toContain(pin);
    }
  });

  it("gives a command a person can run, naming the file", () => {
    const hint = installHint();
    expect(hint).toContain("pip install -r");
    expect(hint).toContain("requirements.txt");
  });

  it("treats a given root as a preference, not the only place to look", () => {
    /*
     * An override that holds no runner falls through to the other candidates,
     * which is what findLabRunner already does for every other caller. Worth a
     * test because the obvious assumption is the opposite — that naming a root
     * excludes the rest — and a test written on that assumption fails here
     * while the behaviour is correct.
     */
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "forge-no-runner-"));
    try {
      expect(labRequirementsPath(empty)).toBe(labRequirementsPath());
      expect(installHint(empty)).toContain("pip install -r");
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  it("names the file in the repository when no runner is found at all", () => {
    // The fallback wording, for a build that shipped without its runner: a
    // person is left with something to act on rather than nothing.
    expect(installHint("\u0000nonexistent")).toContain("requirements.txt");
  });
});
