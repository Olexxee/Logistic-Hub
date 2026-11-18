import unittest
import numpy as np
from build_lagos_sentinel2_ndvi_evidence import asset_url,ndvi_array,_sum_count

class NdviEvidenceTests(unittest.TestCase):
    def test_ndvi(self):
        self.assertAlmostEqual(float(ndvi_array([.2],[.6],[True])[0]),.5,places=6)
    def test_mask_and_zero_denominator(self):
        out=ndvi_array([0,.2],[0,.6],[True,False])
        self.assertTrue(np.isnan(out[0])); self.assertTrue(np.isnan(out[1]))
    def test_s3_url(self):
        self.assertEqual(asset_url("s3://bucket/path/a.tif"),"https://bucket.s3.af-south-1.amazonaws.com/path/a.tif")
    def test_https_url(self):
        u="https://example.com/a.tif"; self.assertEqual(asset_url(u),u)
    def test_group_aggregation(self):
        sums,counts=_sum_count(np.array([[1,1,2],[2,0,1]]),np.array([[.2,.4,.8],[.6,np.nan,.3]]),2)
        self.assertEqual(counts.tolist(),[3,2]); self.assertAlmostEqual(sums[0],.9); self.assertAlmostEqual(sums[1],1.4)
if __name__=="__main__": unittest.main()
