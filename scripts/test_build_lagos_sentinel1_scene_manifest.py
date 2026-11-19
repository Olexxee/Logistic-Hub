import importlib.util
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from shapely.geometry import mapping, box

SCRIPT = Path(__file__).with_name("build-lagos-sentinel1-scene-manifest.py")
SPEC = importlib.util.spec_from_file_location("sentinel1_manifest", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
choose_monthly_scenes = MODULE.choose_monthly_scenes
item_record = MODULE.item_record
load_geojson = MODULE.load_geojson


def asset(href):
    return SimpleNamespace(href=href, media_type="image/tiff; application=geotiff", roles=["data"], title=None)


def item(item_id, acquired, orbit="ascending", relative_orbit=42, coverage_assets=True):
    assets = {"vv": asset("https://example.test/vv.tif"), "vh": asset("https://example.test/vh.tif")}
    if coverage_assets:
        assets["mask"] = asset("https://example.test/mask.tif")
    return SimpleNamespace(
        id=item_id,
        geometry=mapping(box(3.0, 6.0, 4.0, 7.0)),
        properties={"datetime": acquired, "sat:orbit_state": orbit, "sat:relative_orbit": relative_orbit, "platform": "sentinel-1a"},
        assets=assets,
    )


class Sentinel1ManifestTests(unittest.TestCase):
    def test_item_record_preserves_orbit_and_required_assets(self):
        record = item_record(item("scene-1", "2025-07-12T05:00:00Z"), box(3.2, 6.2, 3.8, 6.8))
        self.assertEqual(record["orbitState"], "ascending")
        self.assertEqual(record["relativeOrbit"], 42)
        self.assertEqual(set(record["assets"]), {"vv", "vh", "mask"})
        self.assertEqual(record["assets"]["vv"]["href"], "https://example.test/vv.tif")

    def test_item_without_required_mask_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "missing required mask"):
            item_record(item("scene-2", "2025-07-12T05:00:00Z", coverage_assets=False), box(3.2, 6.2, 3.8, 6.8))

    def test_monthly_selection_keeps_orbit_tracks_separate(self):
        rows = [
            {"id": "a1", "datetime": "2025-07-02T00:00:00Z", "orbitState": "ascending", "relativeOrbit": 42, "aoiCoverageFraction": 0.7},
            {"id": "a2", "datetime": "2025-07-08T00:00:00Z", "orbitState": "ascending", "relativeOrbit": 42, "aoiCoverageFraction": 0.9},
            {"id": "d1", "datetime": "2025-07-05T00:00:00Z", "orbitState": "descending", "relativeOrbit": 137, "aoiCoverageFraction": 0.8},
            {"id": "a3", "datetime": "2025-08-05T00:00:00Z", "orbitState": "ascending", "relativeOrbit": 42, "aoiCoverageFraction": 0.6},
            {"id": "unknown-track", "datetime": "2025-07-09T00:00:00Z", "orbitState": "descending", "relativeOrbit": None, "aoiCoverageFraction": 0.5},
            {"id": "other-track", "datetime": "2025-07-10T00:00:00Z", "orbitState": "descending", "relativeOrbit": 22, "aoiCoverageFraction": 0.5},
        ]
        selected = choose_monthly_scenes(rows)
        self.assertEqual({row["id"] for row in selected}, {"a2", "d1", "a3", "unknown-track", "other-track"})

    def test_load_geojson_filters_lagos_and_rejects_empty(self):
        payload = {"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": mapping(box(3, 6, 4, 7)), "properties": {"stateSourceCode": "LA"}},
            {"type": "Feature", "geometry": mapping(box(5, 6, 6, 7)), "properties": {"stateSourceCode": "DE"}},
        ]}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "candidates.geojson"
            path.write_text(__import__("json").dumps(payload), encoding="utf-8")
            geometry, count = load_geojson(path)
            self.assertEqual(count, 1)
            self.assertAlmostEqual(geometry.area, 1.0)
            with self.assertRaisesRegex(ValueError, "No XX geometries"):
                load_geojson(path, "XX")


if __name__ == "__main__":
    unittest.main()
