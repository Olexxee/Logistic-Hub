from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from shapely.geometry import box, mapping, shape

from assess_lagos_residual_candidates import build_assessment, load_candidates, load_mangrove_overlaps


def feature(geometry, properties):
    return {"type": "Feature", "geometry": mapping(geometry), "properties": properties}


def write_geojson(path: Path, features):
    path.write_text(json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8")


class LagosResidualAssessmentTests(unittest.TestCase):
    def test_load_candidates_filters_lagos_and_assigns_stable_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "candidates.geojson"
            write_geojson(path, [
                feature(box(3.0, 6.0, 3.001, 6.001), {"stateSourceCode": "BY"}),
                feature(box(3.1, 6.1, 3.101, 6.101), {"stateSourceCode": "LA"}),
                feature(box(3.2, 6.2, 3.201, 6.201), {"stateSourceCode": "LA"}),
            ])
            candidates, _ = load_candidates(path)
            self.assertEqual([f["properties"]["candidateId"] for f in candidates], ["LA-0001", "LA-0002"])

    def test_gmw_indices_are_range_checked(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "gmw.geojson"
            write_geojson(path, [feature(box(3.1, 6.1, 3.101, 6.101), {"candidateFeatureIndex": 2})])
            with self.assertRaisesRegex(ValueError, "out-of-range"):
                load_mangrove_overlaps(path, 2)

    def test_compiles_sources_without_adjudicating_or_mutating_geometry(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            candidate = feature(box(3.1, 6.1, 3.101, 6.101), {
                "stateSourceCode": "LA", "worldCoverClass": "grassland", "pixelCount": 1,
            })
            write_geojson(root / "candidates.geojson", [candidate])
            write_geojson(root / "residuals.geojson", [
                feature(box(3.09, 6.09, 3.11, 6.11), {"stateSourceCode": "LA"})
            ])
            s2 = dict(candidate["properties"], candidateId="LA-0001", sentinel2SceneCount=25,
                      sentinel2ValidPixelObservations=10, sentinel2ValidObservationCoveragePct=50.0,
                      sentinel2WaterSharePct=80.0, sentinel2VegetationSharePct=10.0,
                      sentinel2BareSoilSharePct=10.0, sentinel2DarkAreaSharePct=0.0,
                      sentinel2SeasonalEvidence={})
            ndvi = dict(candidate["properties"], candidateId="LA-0001", sentinel2NdviMean=None,
                        sentinel2NdviObservationCount=0, sentinel2NdviSeasonalMean={})
            s1 = dict(candidate["properties"], candidateId="LA-0001", sentinel1SceneCount=58,
                      sentinel1ValidPixelObservations=0, sentinel1ValidObservationCoveragePct=None,
                      sentinel1VvMedianDb=None, sentinel1VhMedianDb=None,
                      sentinel1VhMinusVvMedianDb=None, sentinel1SeasonalEvidence=[])
            write_geojson(root / "s2.geojson", [feature(box(3.1, 6.1, 3.101, 6.101), s2)])
            write_geojson(root / "ndvi.geojson", [feature(box(3.1, 6.1, 3.101, 6.101), ndvi)])
            write_geojson(root / "s1.geojson", [feature(box(3.1, 6.1, 3.101, 6.101), s1)])
            write_geojson(root / "gmw.geojson", [])

            output, summary = root / "assessment.geojson", root / "summary.json"
            result = build_assessment(root / "candidates.geojson", root / "residuals.geojson",
                                      root / "s2.geojson", root / "ndvi.geojson", root / "s1.geojson",
                                      root / "gmw.geojson", output, summary)
            assessed = json.loads(output.read_text(encoding="utf-8"))["features"][0]
            self.assertEqual(assessed["properties"]["assessmentReview"]["disposition"], "PENDING_HUMAN_REVIEW")
            self.assertEqual(assessed["properties"]["assessmentReview"]["opticalWaterShareSignal"],
                             "HIGH_OPTICAL_WATER_SHARE_SIGNAL")
            self.assertIsNone(assessed["properties"]["assessmentEvidence"]["ndvi"]["mean"])
            self.assertTrue(shape(assessed["geometry"]).equals(shape(candidate["geometry"])))
            self.assertFalse(result["interpretation"]["coverageCertified"])
            self.assertFalse(result["interpretation"]["canonicalGeographyModified"])

    def test_rejects_evidence_candidate_id_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            candidate = feature(box(3.1, 6.1, 3.101, 6.101), {"stateSourceCode": "LA"})
            write_geojson(root / "candidates.geojson", [candidate])
            write_geojson(root / "residuals.geojson", [
                feature(box(3.09, 6.09, 3.11, 6.11), {"stateSourceCode": "LA"})
            ])
            wrong = feature(box(3.1, 6.1, 3.101, 6.101), {"candidateId": "LA-9999"})
            for name in ("s2", "ndvi", "s1"):
                write_geojson(root / f"{name}.geojson", [wrong])
            write_geojson(root / "gmw.geojson", [])
            with self.assertRaisesRegex(ValueError, "candidate IDs do not match"):
                build_assessment(root / "candidates.geojson", root / "residuals.geojson",
                                 root / "s2.geojson", root / "ndvi.geojson", root / "s1.geojson",
                                 root / "gmw.geojson", root / "out.geojson", root / "summary.json")


if __name__ == "__main__":
    unittest.main()
