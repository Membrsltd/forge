import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import materials


class TestMaterials(unittest.TestCase):
    def test_known_curated_lookup_by_canonical_key(self):
        with patch.object(materials, "_wikidata_fallback", side_effect=AssertionError("network must not be called")):
            res = materials.material_lookup({"name": "steel_a36"})
        self.assertNotIn("error", res)
        self.assertEqual(res["key"], "steel_a36")
        self.assertEqual(res["source"], "curated")
        self.assertEqual(res["category"], "metal")
        self.assertEqual(res["density_kg_per_m3"], 7850)
        self.assertEqual(res["youngs_modulus_Pa"], 200e9)
        self.assertEqual(res["yield_strength_Pa"], 250e6)

    def test_alias_lookups_case_and_separator_insensitive(self):
        alias_cases = [
            ("mild steel", "steel_a36"),
            ("Teflon", "ptfe"),
            ("Ti-6Al-4V", "titanium_grade5"),
            ("Al 6061-T6", "aluminium_6061"),
            ("CFRP", "cfrp_quasi_iso"),
            ("whatman paper", "cellulose_filter_paper"),
        ]
        with patch.object(materials, "_wikidata_fallback", side_effect=AssertionError("network must not be called")):
            for query, expected_key in alias_cases:
                with self.subTest(query=query, expected_key=expected_key):
                    res = materials.material_lookup({"name": query})
                    self.assertEqual(res["key"], expected_key)
                    self.assertEqual(res["source"], "curated")

    def test_partial_match_fallback_prefers_longest_alias(self):
        with patch.object(materials, "_wikidata_fallback", side_effect=AssertionError("network must not be called")):
            res = materials.material_lookup({"name": "s275 structural steel"})
        self.assertEqual(res["key"], "steel_s275")
        self.assertEqual(res["source"], "curated")

    def test_unknown_material_uses_patched_wikidata_miss_without_network(self):
        with patch.object(materials, "_wikidata_fallback", return_value=None) as mock_wd:
            res = materials.material_lookup({"name": "unobtainium_xyz_999"})
        mock_wd.assert_called_once_with("unobtainium_xyz_999")
        self.assertIn("error", res)

    def test_unknown_material_uses_patched_wikidata_hit_without_network(self):
        stub = {
            "name": "Adamantium",
            "description": "fictional metal",
            "wikidata_id": "Q12345",
            "url": "https://www.wikidata.org/wiki/Q12345",
            "source": "wikidata",
        }
        with patch.object(materials, "_wikidata_fallback", return_value=stub) as mock_wd:
            res = materials.material_lookup({"name": "adamantium_test"})
        mock_wd.assert_called_once_with("adamantium_test")
        self.assertEqual(res["source"], "wikidata")
        self.assertIsNone(res["key"])
        self.assertEqual(res["wikidata"], stub)
        self.assertIn("error", res)

    def test_empty_name_rejected_without_network(self):
        with patch.object(materials, "_wikidata_fallback", side_effect=AssertionError("network must not be called")):
            res = materials.material_lookup({"name": "   "})
        self.assertIn("error", res)

    def test_material_list_all_and_filtered_by_category(self):
        all_items = materials.material_list({})
        self.assertGreater(all_items["total"], 20)
        self.assertEqual(all_items["total"], len(all_items["materials"]))

        polymers = materials.material_list({"category": "polymer"})
        self.assertGreater(polymers["total"], 0)
        self.assertTrue(all(item["category"] == "polymer" for item in polymers["materials"]))


if __name__ == "__main__":
    unittest.main()
