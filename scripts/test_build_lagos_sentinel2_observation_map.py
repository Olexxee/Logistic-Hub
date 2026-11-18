import unittest
from build_lagos_sentinel2_observation_map import asset_url, pct, SCL_INVALID, VALID_CLASSES
class ObservationMapTests(unittest.TestCase):
    def test_s3_asset_url(self):
        self.assertEqual(asset_url("s3://example-bucket/a/b.tif"),"https://example-bucket.s3.af-south-1.amazonaws.com/a/b.tif")
    def test_https_unchanged(self):
        url="https://example.com/asset.tif"; self.assertEqual(asset_url(url),url)
    def test_cloud_shadow_mask(self):
        self.assertEqual(SCL_INVALID,{0,1,3,8,9,10,11}); self.assertNotIn(6,SCL_INVALID)
    def test_valid_classes(self):
        self.assertEqual(VALID_CLASSES,(2,4,5,6,7))
    def test_percentages(self):
        self.assertIsNone(pct(1,0)); self.assertEqual(pct(1,4),25.0)
if __name__=="__main__": unittest.main()
