#!/usr/bin/env python3
"""Unit tests for Lagos/GMW ecological screening geometry."""
import importlib.util
import unittest
from pathlib import Path

import geopandas as gpd
from shapely.geometry import box

SCRIPT_PATH = Path(__file__).with_name("screen-lagos-candidates-gmw.py")
SPEC = importlib.util.spec_from_file_location("screen_lagos_candidates_gmw", SCRIPT_PATH)
SCREENING = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SCREENING)
screen_candidate_geometries = SCREENING.screen_candidate_geometries


class MangroveScreeningTests(unittest.TestCase):
    def setUp(self):
        self.candidates = gpd.GeoDataFrame(
            {
                "candidateFeatureIndex": [0, 1],
                "pixelCount": [100, 50],
            },
            geometry=[
                box(3.0, 6.0, 3.001, 6.001),
                box(3.002, 6.0, 3.003, 6.001),
            ],
            crs="EPSG:4326",
        )

    def test_intersection_keeps_only_overlapping_candidate(self):
        mangrove = box(3.0, 6.0, 3.0005, 6.001)
        overlap = screen_candidate_geometries(self.candidates, mangrove)
        self.assertEqual(overlap["candidateFeatureIndex"].tolist(), [0])
        self.assertEqual(overlap["pixelCount"].sum(), 100)
        self.assertAlmostEqual(
            overlap.geometry.area.iloc[0] / self.candidates.geometry.area.iloc[0],
            0.5,
            places=6,
        )

    def test_no_intersection_returns_empty_result(self):
        overlap = screen_candidate_geometries(
            self.candidates, box(4.0, 7.0, 4.001, 7.001)
        )
        self.assertTrue(overlap.empty)

    def test_rejects_candidates_without_wgs84_crs(self):
        candidates = self.candidates.set_crs("EPSG:32631", allow_override=True)
        with self.assertRaisesRegex(ValueError, "EPSG:4326"):
            screen_candidate_geometries(candidates, box(3.0, 6.0, 3.001, 6.001))


if __name__ == "__main__":
    unittest.main()
