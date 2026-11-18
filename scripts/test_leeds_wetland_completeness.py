import unittest

from leeds_wetland_completeness import assess_wetland_map_completeness


class LeedsWetlandCompletenessTests(unittest.TestCase):
    def test_metadata_sidecars_do_not_count_as_map_payloads(self):
        result = assess_wetland_map_completeness([
            "Wetland Data/Wetlandmap.dbf",
            "Wetland Data/Wetlandmap.prj",
            "Wetland Data/Wetlandmap.shx",
            "Wetland Data/Wetlandmap.shp.xml",
            "Wetland Data/Wetlandmap.tif.aux.xml",
        ])
        self.assertEqual(result["status"], "INCOMPLETE")
        self.assertFalse(result["mapUsableForPolygonReview"])
        self.assertEqual(result["missingVectorPayloads"], ["wetlandmap.shp"])
        self.assertEqual(result["missingRasterPayloads"], ["wetlandmap.tif"])

    def test_complete_vector_and_raster_payloads_are_detected(self):
        result = assess_wetland_map_completeness([
            "Wetland Data/Wetlandmap.shp",
            "Wetland Data/Wetlandmap.shx",
            "Wetland Data/Wetlandmap.dbf",
            "Wetland Data/Wetlandmap.prj",
            "Wetland Data/Wetlandmap.tif",
        ])
        self.assertEqual(result["status"], "COMPLETE")
        self.assertTrue(result["mapUsableForPolygonReview"])
        self.assertTrue(result["rasterLayerAvailable"])
        self.assertEqual(result["missingPayloads"], [])

    def test_paths_and_case_are_normalized(self):
        result = assess_wetland_map_completeness([
            "nested/WETLANDMAP.SHP",
            "nested/WETLANDMAP.SHX",
            "nested/WETLANDMAP.DBF",
            "nested/WETLANDMAP.PRJ",
        ])
        self.assertTrue(result["vectorPolygonLayerAvailable"])
        self.assertFalse(result["rasterLayerAvailable"])
        self.assertEqual(result["status"], "INCOMPLETE")


if __name__ == "__main__":
    unittest.main()
