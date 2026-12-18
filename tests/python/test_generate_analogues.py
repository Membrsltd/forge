import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import runner

# Three measured COX-2 inhibitors, the seeds the generator was built against.
SEEDS = [
    "COc1ccc(-c2c(-c3ccc(S(C)(=O)=O)cc3)[nH]c3ccccc23)cc1",
    "Cc1ccc2[nH]c(-c3ccc(S(N)(=O)=O)cc3)c(-c3ccccc3)c2c1",
    "CS(=O)(=O)c1ccc(-c2[nH]c3ccccc3c2-c2ccc(F)cc2)cc1",
]


def _skip_without_rdkit():
    try:
        import rdkit  # noqa: F401
    except ImportError:
        raise unittest.SkipTest("RDKit is not installed")


class TestGenerateAnalogues(unittest.TestCase):
    def test_same_seeds_give_the_same_molecules(self):
        """The generator must replay, like every other figure the lab reports.

        It did not. BRICSBuild shuffles its reagents, and the fragments reached
        it from a set, whose iteration order Python randomises between
        processes. Asking for 50 molecules returned 17 and asking for 400
        returned 10 from identical seeds, which is how it was noticed. Seeding
        the shuffle alone did not fix it; the set had to be sorted.
        """
        _skip_without_rdkit()
        first = runner.generate_analogues({"seeds": SEEDS, "limit": 6})
        second = runner.generate_analogues({"seeds": SEEDS, "limit": 6})
        self.assertNotIn("error", first)
        self.assertEqual(
            [m["smiles"] for m in first["molecules"]],
            [m["smiles"] for m in second["molecules"]],
        )

    def test_the_part_every_seed_shares_is_derived_and_reported(self):
        """With no pharmacophore given, it works one out and says how big it is.

        The size is not decoration: a core that is nearly the whole seed means
        the products are close analogues and almost nothing else was possible,
        which a reader cannot tell from the molecules alone.
        """
        _skip_without_rdkit()
        result = runner.generate_analogues({"seeds": SEEDS, "limit": 4})
        derived = result.get("pharmacophore_derived")
        self.assertIsNotNone(derived)
        self.assertGreater(derived["atoms"], 0)
        self.assertGreater(derived["share_of_smallest_seed"], 0)
        self.assertIn("The part every seed shares was kept", result["note"])

    def test_every_molecule_says_it_has_never_been_tested(self):
        _skip_without_rdkit()
        result = runner.generate_analogues({"seeds": SEEDS, "limit": 3})
        for molecule in result["molecules"]:
            self.assertTrue(molecule["activity"].startswith("not measured:"))

    def test_a_seed_is_never_returned_as_a_new_molecule(self):
        _skip_without_rdkit()
        from rdkit import Chem

        result = runner.generate_analogues({"seeds": SEEDS, "limit": 8})
        known = {Chem.CanonSmiles(s) for s in SEEDS}
        for molecule in result["molecules"]:
            self.assertNotIn(molecule["smiles"], known)

    def test_one_seed_cannot_have_a_shared_part_and_is_refused(self):
        """Nothing in common means nothing to preserve, and a build with no
        feature to keep returns drug-like rubbish that dropped whatever made
        the parent work."""
        _skip_without_rdkit()
        result = runner.generate_analogues({"seeds": [SEEDS[0]], "limit": 4})
        self.assertIsNone(result.get("pharmacophore_derived"))

    def test_a_fragment_among_the_seeds_is_dropped_rather_than_ruining_the_core(self):
        """ChEMBL files measurements against whatever was in the assay.

        Among the most potent COX-2 entries is a molecule of five heavy atoms.
        One of those among the seeds drags the shared core to nothing, and a
        core of nothing is no constraint at all.
        """
        _skip_without_rdkit()
        result = runner.generate_analogues({"seeds": SEEDS + ["CCO"], "limit": 4})
        self.assertEqual(result["seeds_dropped_as_fragments"], 1)
        self.assertEqual(result["seeds"], len(SEEDS))
        self.assertIsNotNone(result.get("pharmacophore_derived"))

    def test_a_core_too_small_to_constrain_generates_nothing(self):
        """The failure this guards against arrived silently.

        An empty SMARTS is falsy, so a collapsed core left the build with no
        constraint at all - the exact outcome the constraint exists to
        prevent - and it returned drug-like molecules bearing no relation to
        the target.
        """
        _skip_without_rdkit()
        unrelated = [
            "CC(=O)Oc1ccccc1C(=O)O",
            "CN1CCC[C@H]1c1cccnc1",
            "CC(C)Cc1ccc(C(C)C(=O)O)cc1",
            "Clc1ccccc1C1=NCC(=O)Nc2ccc(Cl)cc21",
        ]
        result = runner.generate_analogues({"seeds": unrelated, "limit": 4})
        self.assertEqual(result["molecules"], [])
        self.assertIsNone(result["pharmacophore_derived"])
        self.assertIn("share too little to build from", result["note"])

    def test_it_drops_the_least_potent_seeds_rather_than_losing_the_core(self):
        """More seeds is not monotonically better, which effort levels assumed.

        The shared part shrinks as molecules are added to share it, and past a
        point it vanishes: three COX-2 seeds share 24 atoms, six share 11, and
        eleven share none at all — at which point the highest effort level
        produced nothing whatsoever. The longest prefix that still shares a
        meaningful part is used instead, so asking for more never returns less.
        """
        _skip_without_rdkit()
        unrelated = [
            "CC(=O)Oc1ccccc1C(=O)O",
            "CN1CCC[C@H]1c1cccnc1",
            "CC(C)Cc1ccc(C(C)C(=O)O)cc1",
        ]
        # The related seeds come first, so the prefix that survives is theirs.
        result = runner.generate_analogues({"seeds": SEEDS + unrelated, "limit": 4})
        self.assertIsNotNone(result.get("pharmacophore_derived"))
        self.assertGreaterEqual(result["pharmacophore_derived"]["atoms"], 8)
        # It used fewer than it was given, and says how many it used.
        self.assertLess(result["seeds"], len(SEEDS) + len(unrelated))
        self.assertGreater(len(result["molecules"]), 0)

    def test_a_missing_fragment_database_falls_back_rather_than_failing(self):
        """CReM's database is a gigabyte and is not bundled.

        Most machines will not have it, so its absence has to be an ordinary
        case: BRICS still runs on the seeds themselves and the run still
        happens. The reply says which generator produced the molecules, because
        they are not the same kind of result.
        """
        _skip_without_rdkit()
        result = runner.generate_analogues(
            {"seeds": SEEDS, "limit": 4, "cremDb": os.path.join("C:", "nowhere", "missing.db")}
        )
        self.assertEqual(result["method"], "brics")
        self.assertIsNone(result["crem_radius"])
        self.assertGreater(len(result["molecules"]), 0)
        self.assertIn("Assembled from fragments of the seed molecules", result["note"])

    def test_no_database_argument_at_all_is_also_brics(self):
        _skip_without_rdkit()
        result = runner.generate_analogues({"seeds": SEEDS, "limit": 3})
        self.assertEqual(result["method"], "brics")

    def test_it_uses_the_fragment_database_when_there_is_one(self):
        """Where the database exists, the swap draws on all of ChEMBL.

        Measured on six COX-2 actives: ten times the new ring systems per
        molecule as BRICS, and fifteen times faster. Skipped where the database
        is absent, which includes CI.
        """
        _skip_without_rdkit()
        try:
            import crem  # noqa: F401
        except ImportError:
            raise unittest.SkipTest("CReM is not installed")
        database = os.path.join(
            os.environ.get("APPDATA", ""), "Forge", "lab-data", "crem", "chembl22_sa2_hac12.db"
        )
        if not os.path.exists(database):
            raise unittest.SkipTest("the CReM fragment database is not on this machine")
        result = runner.generate_analogues(
            {"seeds": SEEDS, "limit": 6, "cremDb": database, "cremRadius": 2}
        )
        self.assertEqual(result["method"], "crem")
        self.assertEqual(result["crem_radius"], 2)
        self.assertGreater(len(result["molecules"]), 0)
        # The shared-core constraint does not apply: CReM preserves the
        # surrounding chemistry by construction, and demanding the core on top
        # would discard the scaffold novelty it exists to find.
        self.assertEqual(result["pharmacophore_features_required"], 0)
        self.assertIn("same chemical context", result["note"])

    def test_it_refuses_when_given_no_seeds(self):
        self.assertIn("error", runner.generate_analogues({"seeds": []}))
        self.assertIn("error", runner.generate_analogues({}))


if __name__ == "__main__":
    unittest.main()
