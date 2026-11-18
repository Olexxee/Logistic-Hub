import importlib.util
from pathlib import Path
import unittest

MODULE_PATH = Path(__file__).with_name("diagnose-nigeria-lga-exact-overlay.py")
SPEC = importlib.util.spec_from_file_location("nigeria_lga_exact_overlay", MODULE_PATH)
overlay = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(overlay)


def feature(code, name, coordinates, parent=None):
    properties = {"statecode": code, "statename": name} if parent is None else {
        "lgacode": code, "lganame": name, "statecode": parent,
    }
    return {"type": "Feature", "properties": properties,
            "geometry": {"type": "Polygon", "coordinates": [coordinates]}}


class ExactOverlayTests(unittest.TestCase):
    def setUp(self):
        self.old_states, self.old_lgas = overlay.EXPECTED_STATES, overlay.EXPECTED_LGAS
        overlay.EXPECTED_STATES, overlay.EXPECTED_LGAS = 1, 2

    def tearDown(self):
        overlay.EXPECTED_STATES, overlay.EXPECTED_LGAS = self.old_states, self.old_lgas

    def run_overlay(self, lga_geometries):
        states = {"type": "FeatureCollection", "features": [
            feature("ST", "Synthetic State", [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]])
        ]}
        lgas = {"type": "FeatureCollection", "features": [
            feature(f"L{i}", f"LGA {i}", geometry, "ST")
            for i, geometry in enumerate(lga_geometries)
        ]}
        return overlay.analyze_feature_collections(states, lgas, expected={"states": 1, "lgas": 2})

    def test_shared_edge_complete_coverage_has_zero_residual(self):
        report = self.run_overlay([
            [[0, 0], [1, 0], [1, 2], [0, 2], [0, 0]],
            [[1, 0], [2, 0], [2, 2], [1, 2], [1, 0]],
        ])
        state = report["states"][0]
        self.assertAlmostEqual(state["stateMinusLgaResidual"]["areaSquareMeters"], 0, places=3)
        self.assertAlmostEqual(state["lgaInteriorOverlapArea"], 0, places=3)
        self.assertFalse(report["interpretation"]["coverageCertified"])

    def test_uncovered_area_is_returned_as_unclassified_residual(self):
        report = self.run_overlay([
            [[0, 0], [1, 0], [1, 2], [0, 2], [0, 0]],
            [[1, 0], [1.5, 0], [1.5, 2], [1, 2], [1, 0]],
        ])
        state = report["states"][0]
        self.assertGreater(state["stateMinusLgaResidual"]["areaSquareMeters"], 0)
        self.assertEqual(report["residualGeoJson"]["features"][0]["properties"]["interpretation"],
                         "UNCLASSIFIED_STATE_MINUS_LGA_RESIDUAL")

    def test_invalid_source_geometry_fails_closed_without_repair(self):
        with self.assertRaisesRegex(ValueError, "Invalid source geometry"):
            self.run_overlay([
                [[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]],
                [[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]],
            ])


if __name__ == "__main__":
    unittest.main()
