#!/usr/bin/env python3
"""Tests for Sentinel-2 scene metadata selection."""
import importlib.util
import unittest
import json
import tempfile
from pathlib import Path
from types import SimpleNamespace

from shapely.geometry import box

SCRIPT = Path(__file__).with_name("build-lagos-sentinel2-scene-manifest.py")
SPEC = importlib.util.spec_from_file_location("sentinel_manifest", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def fake_item(item_id, date, cloud, geometry=None):
    return SimpleNamespace(
        id=item_id,
        geometry=(geometry or box(3.0, 6.0, 3.1, 6.1)).__geo_interface__,
        properties={"datetime": date, "eo:cloud_cover": cloud, "platform": "sentinel-2b"},
        assets={"visual": SimpleNamespace(href="https://example.invalid/visual.tif", media_type="image/tiff", roles=["visual"], title="Preview")},
    )


class SentinelManifestTests(unittest.TestCase):
    def test_geojson_loader_filters_to_lagos_source_code(self):
        payload = {
            "type": "FeatureCollection",
            "features": [
                {"type": "Feature", "properties": {"stateSourceCode": "LA"}, "geometry": box(3, 6, 3.1, 6.1).__geo_interface__},
                {"type": "Feature", "properties": {"stateSourceCode": "DE"}, "geometry": box(5, 5, 5.1, 5.1).__geo_interface__},
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "residual.geojson"
            path.write_text(json.dumps(payload), encoding="utf-8")
            geometry, count = MODULE.load_geojson(path)
        self.assertEqual(count, 1)
        self.assertAlmostEqual(geometry.area, 0.01)

    def test_monthly_selection_prefers_lowest_cloud(self):
        rows = [
            {"id": "scene-cloudy", "datetime": "2025-06-03T10:00:00Z", "cloudCoverPercent": 40.0},
            {"id": "scene-clear", "datetime": "2025-06-18T10:00:00Z", "cloudCoverPercent": 8.0},
            {"id": "scene-july", "datetime": "2025-07-12T10:00:00Z", "cloudCoverPercent": 15.0},
        ]
        selected = MODULE.choose_monthly_scenes(rows)
        self.assertEqual([row["id"] for row in selected], ["scene-clear", "scene-july"])

    def test_item_record_rejects_non_intersecting_footprint(self):
        aoi = box(3.0, 6.0, 3.1, 6.1)
        item = fake_item("outside", "2025-06-03T10:00:00Z", 5.0, box(4.0, 7.0, 4.1, 7.1))
        self.assertIsNone(MODULE.item_record(item, aoi))

    def test_item_record_rejects_cloudy_scene(self):
        aoi = box(3.0, 6.0, 3.1, 6.1)
        item = fake_item("cloudy", "2025-06-03T10:00:00Z", 95.0)
        self.assertIsNone(MODULE.item_record(item, aoi, aoi.area))

    def test_item_record_captures_footprint_and_asset_provenance(self):
        aoi = box(3.0, 6.0, 3.1, 6.1)
        item = fake_item("intersects", "2025-06-03T10:00:00Z", 12.5)
        record = MODULE.item_record(item, aoi, aoi.area)
        self.assertEqual(record["id"], "intersects")
        self.assertEqual(record["cloudCoverPercent"], 12.5)
        self.assertEqual(record["assets"]["visual"]["href"], "https://example.invalid/visual.tif")
        self.assertGreater(record["aoiCoverageFraction"], 0.99)


if __name__ == "__main__":
    unittest.main()
