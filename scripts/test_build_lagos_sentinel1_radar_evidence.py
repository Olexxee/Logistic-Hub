import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import mapping, box

SCRIPT = Path(__file__).with_name("build-lagos-sentinel1-radar-evidence.py")
SPEC = importlib.util.spec_from_file_location("sentinel1_radar_evidence", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class Sentinel1RadarEvidenceTests(unittest.TestCase):
    def test_s3_asset_uri_is_converted_to_public_https(self):
        source = "s3://deafrica-sentinel-1/s1_rtc/N06E003/test_VV.tif"
        self.assertEqual(
            MODULE.s3_to_https(source),
            "https://deafrica-sentinel-1.s3.af-south-1.amazonaws.com/s1_rtc/N06E003/test_VV.tif",
        )
        self.assertEqual(MODULE.s3_to_https("https://example.test/data.tif"), "https://example.test/data.tif")
        with self.assertRaises(ValueError):
            MODULE.s3_to_https("file:///tmp/data.tif")

    def test_valid_backscatter_requires_mask_one_and_positive_finite_bands(self):
        vv = np.array([[0.1, 0.2, np.nan, 0.4, 0.0]], dtype=np.float32)
        vh = np.array([[0.01, 0.02, 0.03, np.inf, 0.05]], dtype=np.float32)
        mask = np.array([[1, 2, 1, 1, 1]], dtype=np.uint8)
        self.assertEqual(MODULE.valid_backscatter(vv, vh, mask).tolist(), [[True, False, False, False, False]])

    def test_scene_summary_uses_linear_to_db_and_excludes_shadow(self):
        labels = np.array([[1, 1, 1, 2, 2]], dtype=np.int32)
        vv = np.array([[0.1, 0.1, 0.4, 0.2, 0.2]], dtype=np.float32)
        vh = np.array([[0.01, 0.01, 0.04, 0.02, 0.02]], dtype=np.float32)
        mask = np.array([[1, 1, 2, 1, 0]], dtype=np.uint8)
        result = MODULE.summarize_scene_arrays(labels, vv, vh, mask, 2)
        self.assertEqual(result[1]["validPixelCount"], 2)
        self.assertAlmostEqual(result[1]["vvMedianDb"], -10.0, places=5)
        self.assertAlmostEqual(result[1]["vhMedianDb"], -20.0, places=5)
        self.assertAlmostEqual(result[1]["vhMinusVvMedianDb"], -10.0, places=5)
        self.assertEqual(result[2]["validPixelCount"], 1)

    def test_empty_valid_scene_returns_empty_summary(self):
        labels = np.array([[1, 1]], dtype=np.int32)
        values = np.array([[0.1, 0.2]], dtype=np.float32)
        mask = np.array([[0, 2]], dtype=np.uint8)
        self.assertEqual(MODULE.summarize_scene_arrays(labels, values, values, mask, 1), {})

    def test_candidate_loader_keeps_only_lagos_and_assigns_stable_ids(self):
        payload = {
            "type": "FeatureCollection",
            "features": [
                {"type": "Feature", "geometry": mapping(box(3.0, 6.0, 3.1, 6.1)), "properties": {"stateSourceCode": "LA"}},
                {"type": "Feature", "geometry": mapping(box(5.0, 6.0, 5.1, 6.1)), "properties": {"stateSourceCode": "DE"}},
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "candidates.geojson"
            path.write_text(json.dumps(payload), encoding="utf-8")
            features, geometries = MODULE.load_lagos_candidates(path)
        self.assertEqual(len(features), 1)
        self.assertEqual(len(geometries), 1)
        self.assertEqual(features[0]["properties"]["candidateId"], "LA-0001")


if __name__ == "__main__":
    unittest.main()
