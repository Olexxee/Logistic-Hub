import importlib.util
from pathlib import Path
import unittest

import numpy as np
from rasterio.io import MemoryFile
from rasterio.transform import from_origin
from shapely.geometry import box

MODULE_PATH = Path(__file__).with_name("analyze-nigeria-lga-residual-worldcover.py")
SPEC = importlib.util.spec_from_file_location("residual_worldcover_zonal", MODULE_PATH)
zonal = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(zonal)


class WorldCoverZonalTests(unittest.TestCase):
    def test_tile_naming_for_nigeria_tiles(self):
        self.assertEqual(zonal._tile_name(3.5, 6.5), "N06E003")
        self.assertEqual(zonal._tile_name(5.5, 5.5), "N03E003")
        self.assertEqual(zonal._tile_name(-0.5, -0.5), "S03W003")

    def test_counts_all_pixel_centres_inside_polygon_by_class(self):
        values = np.full((10, 10), 50, dtype=np.uint8)
        values[2:4, 2:8] = 80
        with MemoryFile() as memory:
            with memory.open(
                driver="GTiff",
                height=10,
                width=10,
                count=1,
                dtype="uint8",
                crs="EPSG:4326",
                transform=from_origin(0, 1, 0.1, 0.1),
            ) as dataset:
                dataset.write(values, 1)
                geometry = box(0.2, 0.2, 0.8, 0.8)
                counts = zonal._count_geometry_in_dataset(dataset, geometry)
                candidates = zonal._extract_land_cover_review_candidates(dataset, geometry, "ST", "Test")
        self.assertEqual(counts[80], 12)
        self.assertEqual(counts[50], 24)
        self.assertEqual(sum(counts.values()), 36)
        self.assertEqual(sum(item["properties"]["pixelCount"] for item in candidates), 24)
        self.assertEqual({item["properties"]["worldCoverClassCode"] for item in candidates}, {50})

    def test_rejects_non_feature_collection(self):
        with self.assertRaisesRegex(ValueError, "FeatureCollection"):
            zonal.analyze_residuals({"type": "Feature"}, "abc")


if __name__ == "__main__":
    unittest.main()
