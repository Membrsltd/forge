"""Everything the lab imports must be declared in the list that ships with it.

The chemistry packages were once pinned only in the test requirements, which
end users never see. A release therefore shipped a lab that reported "RDKit is
not installed" and gave no list of what to install, against versions it had
been tested against but never told anyone about.

The manifest at tools/lab-runner/requirements.txt is now the single list: CI
installs from it, electron-builder ships it, and the app points at it when a
tool is missing. This test is what stops the two drifting apart again — an
import added to the runner without a pin beside it fails here rather than at a
user's machine months later.
"""

import ast
import os
import re
import unittest

HERE = os.path.dirname(__file__)
LAB_RUNNER = os.path.abspath(os.path.join(HERE, "..", "..", "tools", "lab-runner"))
REQUIREMENTS = os.path.join(LAB_RUNNER, "requirements.txt")
RUNNER = os.path.join(LAB_RUNNER, "runner.py")

# Import names that differ from the distribution that provides them.
PROVIDED_BY = {
    "sklearn": "scikit-learn",
    "PIL": "pillow",
    "cv2": "opencv-python",
    "yaml": "pyyaml",
}

# Shipped alongside the runner rather than installed, or part of Python itself.
NOT_A_DEPENDENCY = {
    # Modules that live in tools/lab-runner next to runner.py.
    "circuit",
    "circuit_dynamic",
    "circuit_ngspice",
    "business_calc",
    "dynamics",
    "engineering",
    "materials",
    "gpu_detect",
    "boltz2",
    "math_check",
    "physics_check",
    "prep_alphafold",
    "rfdiffusion",
    # runner.py imports itself when re-entered as a module.
    "runner",
}


def _optional():
    """Packages the manifest names as optional, in "# optional: name" lines.

    Docking cannot be installed everywhere — AutoDock Vina publishes no Windows
    wheel — so vina, meeko and openbabel are imported where they are needed and
    degrade by name when absent. Declaring them keeps the rule strict without
    pretending they ship: nothing may be imported that this list has never
    heard of, but a list entry may say "optional" out loud.
    """
    names = set()
    with open(REQUIREMENTS, encoding="utf-8") as handle:
        for line in handle:
            match = re.match(r"#\s*optional:\s*([A-Za-z0-9_.\-]+)", line.strip())
            if match:
                names.add(match.group(1).lower())
    return names


def _declared():
    """Package names pinned in the manifest, lowercased."""
    names = set()
    with open(REQUIREMENTS, encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith("#") or line.startswith("-"):
                continue
            name = re.split(r"[=<>!~\[; ]", line, maxsplit=1)[0].strip()
            if name:
                names.add(name.lower())
    return names


def _imported():
    """Top-level modules runner.py imports, including inside functions."""
    with open(RUNNER, encoding="utf-8") as handle:
        tree = ast.parse(handle.read())
    found = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                found.add(alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom):
            # Relative imports have no module of their own to install.
            if node.level == 0 and node.module:
                found.add(node.module.split(".")[0])
    return found


class TestRequirementsCoverTheRunner(unittest.TestCase):
    def test_the_manifest_ships_beside_the_runner(self):
        """electron-builder copies the whole folder, so it travels with it."""
        self.assertTrue(os.path.exists(RUNNER), RUNNER)
        self.assertTrue(os.path.exists(REQUIREMENTS), REQUIREMENTS)

    def test_every_third_party_import_is_pinned(self):
        import sys

        stdlib = set(getattr(sys, "stdlib_module_names", set()))
        declared = _declared() | _optional()
        missing = []
        for module in sorted(_imported()):
            if module in stdlib or module in NOT_A_DEPENDENCY:
                continue
            distribution = PROVIDED_BY.get(module, module).lower()
            if distribution not in declared:
                missing.append(f"{module} (install as {distribution})")
        self.assertEqual(
            missing,
            [],
            "runner.py imports these but tools/lab-runner/requirements.txt does not pin them. "
            "A release would ship a lab that cannot run them and no list of what to install.",
        )

    def test_the_optional_tools_are_named_rather_than_silent(self):
        """Docking's packages are declared optional, not simply left out.

        Vina has no Windows wheel, so it cannot be pinned; leaving it
        undeclared would mean the manifest said nothing about a package the
        runner imports.
        """
        self.assertEqual({"vina", "meeko", "openbabel"} - _optional(), set())

    def test_every_pin_is_exact(self):
        """A release says which versions it was tested against, not a range.

        A floating pin means the lab a user installs is not the lab CI tested,
        and the figures this app reports are only as good as the versions that
        produced them.
        """
        loose = []
        with open(REQUIREMENTS, encoding="utf-8") as handle:
            for number, line in enumerate(handle, start=1):
                line = line.strip()
                if not line or line.startswith("#") or line.startswith("-"):
                    continue
                if "==" not in line:
                    loose.append(f"line {number}: {line}")
        self.assertEqual(loose, [], "every requirement should be pinned with ==")


if __name__ == "__main__":
    unittest.main()
