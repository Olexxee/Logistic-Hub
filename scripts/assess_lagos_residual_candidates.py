#!/usr/bin/env python3
"""Compile existing Lagos residual evidence and validate candidate polygon geometry.

This is evidence packaging and geometry QA only. It does not classify land cover,
adjudicate administrative boundaries, or mutate canonical geography.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import statistics
from collections import Counter
from pathlib import Path
from typing import Any

from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import transform as transform_geometry, unary_union
from shapely.strtree import STRtree

STATE_CODE = "LA"
STATE_CRS = "EPSG:32631"
SCHEMA_VERSION = "1.0.0"


def read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def distribution(values: list[float]) -> dict[str, float | None]:
    if not values:
        return {"min": None, "median": None, "max": None}
    return {"min": round(min(values), 6), "median": round(float(statistics.median(values)), 6), "max": round(max(values), 6)}


def index_by_candidate_id(path: Path, label: str) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    for feature in read_json(path).get("features", []):
        candidate_id = (feature.get("properties") or {}).get("candidateId")
        if not candidate_id:
            raise ValueError(f"{label} feature is missing candidateId")
        if candidate_id in result:
            raise ValueError(f"{label} contains duplicate candidateId: {candidate_id}")
        result[candidate_id] = feature["properties"]
    return result


def load_candidates(path: Path) -> tuple[list[dict[str, Any]], list[Any]]:
    features = [
        feature for feature in read_json(path).get("features", [])
        if (feature.get("properties") or {}).get("stateSourceCode") == STATE_CODE
    ]
    if not features:
        raise ValueError("No Lagos candidate polygons found")
    geometries = []
    for index, feature in enumerate(features, start=1):
        if not feature.get("geometry"):
            raise ValueError(f"Candidate at Lagos index {index - 1} has no geometry")
        feature.setdefault("properties", {})["candidateId"] = f"LA-{index:04d}"
        geometries.append(shape(feature["geometry"]))
    return features, geometries


def load_mangrove_overlaps(path: Path, candidate_count: int) -> dict[int, dict[str, Any]]:
    overlaps: dict[int, dict[str, Any]] = {}
    for feature in read_json(path).get("features", []):
        props = feature.get("properties") or {}
        index = props.get("candidateFeatureIndex")
        if not isinstance(index, int) or index < 0 or index >= candidate_count:
            raise ValueError(f"GMW overlap has out-of-range candidateFeatureIndex: {index}")
        if index in overlaps:
            raise ValueError(f"GMW overlap contains duplicate candidateFeatureIndex: {index}")
        if not feature.get("geometry"):
            raise ValueError(f"GMW overlap for candidate index {index} has no geometry")
        overlaps[index] = {"properties": props, "geometry": shape(feature["geometry"])}
    return overlaps


def geometry_metrics(geometries: list[Any]) -> dict[str, Any]:
    transformer = Transformer.from_crs("EPSG:4326", STATE_CRS, always_xy=True)
    projected = [transform_geometry(transformer.transform, geom) for geom in geometries]
    invalid = [i for i, geom in enumerate(geometries) if geom.is_empty or not geom.is_valid]
    wrong_types = [i for i, geom in enumerate(geometries) if geom.geom_type not in {"Polygon", "MultiPolygon"}]
    areas = [geom.area for geom in projected]
    tree = STRtree(projected)
    overlap_pairs = []
    overlap_area = 0.0
    for left_index, left in enumerate(projected):
        for right_index in tree.query(left):
            right_index = int(right_index)
            if right_index <= left_index:
                continue
            intersection_area = left.intersection(projected[right_index]).area
            if intersection_area > 0.01:
                overlap_pairs.append((left_index, right_index, intersection_area))
                overlap_area += intersection_area
    union = unary_union(projected)
    return {
        "projected": projected,
        "union": union,
        "metrics": {
            "geometryCrs": "EPSG:4326",
            "areaCalculationCrs": STATE_CRS,
            "featureCount": len(geometries),
            "emptyOrInvalidGeometryCount": len(invalid),
            "emptyOrInvalidCandidateIds": [f"LA-{i + 1:04d}" for i in invalid[:50]],
            "nonPolygonGeometryCount": len(wrong_types),
            "candidateAreaSumSquareMeters": round(sum(areas), 3),
            "candidateUnionAreaSquareMeters": round(union.area, 3),
            "positiveAreaOverlapPairCount": len(overlap_pairs),
            "positiveAreaOverlapSquareMeters": round(overlap_area, 3),
            "candidateAreaSquareMeters": distribution(areas),
            "overlapPairs": [
                {"candidateIdA": f"LA-{a + 1:04d}", "candidateIdB": f"LA-{b + 1:04d}", "overlapSquareMeters": round(area, 3)}
                for a, b, area in overlap_pairs[:100]
            ],
            "overlapPairsTruncated": len(overlap_pairs) > 100,
        },
    }


def build_assessment(candidates_path: Path, residual_path: Path, worldcover_report_path: Path,
                     sentinel2_path: Path, ndvi_path: Path, sentinel1_path: Path, gmw_path: Path,
                     output_path: Path, residual_output_path: Path, summary_path: Path) -> dict[str, Any]:
    features, geometries = load_candidates(candidates_path)
    candidate_ids = [feature["properties"]["candidateId"] for feature in features]
    candidate_set = set(candidate_ids)
    evidence = {
        "sentinel2": index_by_candidate_id(sentinel2_path, "Sentinel-2"),
        "ndvi": index_by_candidate_id(ndvi_path, "NDVI"),
        "sentinel1": index_by_candidate_id(sentinel1_path, "Sentinel-1"),
    }
    for label, rows in evidence.items():
        if set(rows) != candidate_set:
            raise ValueError(f"{label} candidate IDs do not match source candidates; missing={sorted(candidate_set - set(rows))[:10]}, extra={sorted(set(rows) - candidate_set)[:10]}")

    mangrove = load_mangrove_overlaps(gmw_path, len(features))
    transformer = Transformer.from_crs("EPSG:4326", STATE_CRS, always_xy=True)
    geometry_report = geometry_metrics(geometries)
    residual_features = [
        feature for feature in read_json(residual_path).get("features", [])
        if (feature.get("properties") or {}).get("stateSourceCode") == STATE_CODE and feature.get("geometry")
    ]
    if len(residual_features) != 1:
        raise ValueError(f"Expected exactly one Lagos residual feature, found {len(residual_features)}")
    residual_feature = residual_features[0]
    residual_projected = transform_geometry(transformer.transform, shape(residual_feature["geometry"]))
    worldcover_report = read_json(worldcover_report_path)
    if worldcover_report.get("residualGeoJsonSha256") != sha256(residual_path):
        raise ValueError("WorldCover report residual hash does not match the supplied residual GeoJSON")
    worldcover_rows = [
        row for row in worldcover_report.get("features", [])
        if row.get("stateSourceCode") == STATE_CODE
    ]
    if len(worldcover_rows) != 1:
        raise ValueError(f"Expected exactly one Lagos WorldCover report row, found {len(worldcover_rows)}")
    worldcover_lagos = worldcover_rows[0]
    candidate_union = geometry_report["union"]
    outside_area = candidate_union.difference(residual_projected).area
    residual_area = residual_projected.area

    class_counts = Counter()
    optical_coverage, optical_water_share, ndvi_values = [], [], []
    optical_sampled = radar_sampled = features_with_gmw = 0
    mangrove_area = 0.0
    signals = Counter()

    for index, feature in enumerate(features):
        props = feature["properties"]
        candidate_id = candidate_ids[index]
        s2, ndvi, s1 = (evidence[key][candidate_id] for key in ("sentinel2", "ndvi", "sentinel1"))
        geom = geometries[index]
        projected = geometry_report["projected"][index]
        class_counts[props.get("worldCoverClass") or "unknown"] += 1

        s2_samples = int(s2.get("sentinel2ValidPixelObservations") or 0)
        s2_coverage = s2.get("sentinel2ValidObservationCoveragePct")
        water_share = s2.get("sentinel2WaterSharePct")
        ndvi_count = int(ndvi.get("sentinel2NdviObservationCount") or 0)
        radar_samples = int(s1.get("sentinel1ValidPixelObservations") or 0)
        optical_sampled += int(s2_samples > 0)
        radar_sampled += int(radar_samples > 0)
        if s2_coverage is not None:
            optical_coverage.append(float(s2_coverage))
        if water_share is not None:
            optical_water_share.append(float(water_share))
        if ndvi.get("sentinel2NdviMean") is not None:
            ndvi_values.append(float(ndvi["sentinel2NdviMean"]))

        if water_share is None or s2_coverage is None or float(s2_coverage) == 0:
            signal = "INSUFFICIENT_OPTICAL_EVIDENCE"
        elif float(water_share) >= 70:
            signal = "HIGH_OPTICAL_WATER_SHARE_SIGNAL"
        elif float(water_share) <= 30:
            signal = "LOW_OPTICAL_WATER_SHARE_SIGNAL"
        else:
            signal = "MIXED_OPTICAL_WATER_SHARE_SIGNAL"
        signals[signal] += 1

        gmw = mangrove.get(index)
        gmw_area = 0.0
        if gmw:
            features_with_gmw += 1
            gmw_geom = transform_geometry(transformer.transform, gmw["geometry"])
            gmw_area = projected.intersection(gmw_geom).area
            mangrove_area += gmw_area

        props.update({
            "assessmentGeometryAreaSquareMeters": round(projected.area, 3),
            "assessmentGeometryValid": bool(geom.is_valid and not geom.is_empty),
            "assessmentEvidence": {
                "sentinel2": {
                    "sceneCount": s2.get("sentinel2SceneCount"),
                    "validPixelObservations": s2_samples,
                    "validObservationCoveragePct": s2_coverage,
                    "waterSharePct": water_share,
                    "vegetationSharePct": s2.get("sentinel2VegetationSharePct"),
                    "bareSoilSharePct": s2.get("sentinel2BareSoilSharePct"),
                    "darkAreaSharePct": s2.get("sentinel2DarkAreaSharePct"),
                    "seasonalEvidence": s2.get("sentinel2SeasonalEvidence"),
                },
                "ndvi": {
                    "mean": ndvi.get("sentinel2NdviMean"),
                    "observationCount": ndvi_count,
                    "seasonalMean": ndvi.get("sentinel2NdviSeasonalMean"),
                },
                "sentinel1": {
                    "sceneCount": s1.get("sentinel1SceneCount"),
                    "validPixelObservations": radar_samples,
                    "validObservationCoveragePct": s1.get("sentinel1ValidObservationCoveragePct"),
                    "vvMedianDb": s1.get("sentinel1VvMedianDb"),
                    "vhMedianDb": s1.get("sentinel1VhMedianDb"),
                    "vhMinusVvMedianDb": s1.get("sentinel1VhMinusVvMedianDb"),
                    "seasonalEvidence": s1.get("sentinel1SeasonalEvidence"),
                },
                "globalMangroveWatch": {
                    "intersectsMappedMangrove": bool(gmw),
                    "overlapAreaSquareMeters": round(gmw_area, 3),
                    "pixelCount": gmw["properties"].get("pixelCount", 0) if gmw else 0,
                    "sourceLayerCount": gmw["properties"].get("gmwSourceLayerCount", 0) if gmw else 0,
                },
            },
            "assessmentReview": {
                "opticalWaterShareSignal": signal,
                "evidenceAvailability": {
                    "sentinel2": s2_samples > 0,
                    "ndvi": ndvi_count > 0,
                    "sentinel1": radar_samples > 0,
                    "globalMangroveWatchOverlap": bool(gmw),
                },
                "disposition": "PENDING_HUMAN_REVIEW",
                "reviewNotes": None,
                "reviewedBy": None,
                "reviewedAt": None,
            },
            "assessmentInterpretation": "EVIDENCE_COMPILATION_AND_GEOMETRY_QA_ONLY",
            "notConfirmedAdministrativeGap": True,
        })

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps({
        "type": "FeatureCollection", "name": "lagos-residual-candidate-assessment", "features": features,
    }, separators=(",", ":")) + "\n", encoding="utf-8")

    residual_output_path.parent.mkdir(parents=True, exist_ok=True)
    residual_properties = residual_feature.get("properties") or {}
    worldcover_properties = {
        "product": worldcover_report["worldCover"].get("product"),
        "resolutionMeters": worldcover_report["worldCover"].get("resolutionMeters"),
        "pixelCountInsideResidual": worldcover_lagos.get("worldCoverPixelCountInsideResidual"),
        "classCounts": worldcover_lagos.get("classCounts"),
        "classPercentages": worldcover_lagos.get("classPercentages"),
        "waterWetlandMangrovePixelCount": worldcover_lagos.get("waterWetlandMangrovePixelCount"),
        "waterWetlandMangrovePercent": worldcover_lagos.get("waterWetlandMangrovePercent"),
        "pixelInclusionRule": worldcover_report["worldCover"].get("pixelInclusionRule"),
        "vintage": worldcover_report["interpretation"].get("worldCoverVintage"),
    }
    residual_assessment = {
        "type": "Feature",
        "geometry": residual_feature["geometry"],
        "properties": {
            "stateSourceCode": STATE_CODE,
            "stateName": residual_properties.get("stateName", "Lagos"),
            "assessmentType": "STATE_MINUS_LGA_RESIDUAL_POLYGON",
            "residualAreaSquareMeters": residual_properties.get("areaSquareMeters"),
            "worldCoverZonalEvidence": worldcover_properties,
            "nonWaterCandidateAssessment": {
                "candidateFeatureCount": len(features),
                "candidateUnionAreaSquareMeters": round(candidate_union.area, 3),
                "candidateShareOfResidualPct": round(100 * candidate_union.area / residual_area, 6) if residual_area else None,
                "candidateFeaturesWithSentinel2Observations": optical_sampled,
                "candidateFeaturesWithNdviObservations": sum(int(evidence["ndvi"][cid].get("sentinel2NdviObservationCount") or 0) > 0 for cid in candidate_ids),
                "candidateFeaturesWithSentinel1Observations": radar_sampled,
                "candidateFeaturesIntersectingGlobalMangroveWatch": features_with_gmw,
                "globalMangroveWatchOverlapAreaSquareMeters": round(mangrove_area, 3),
            },
            "reviewDisposition": "PENDING_HUMAN_REVIEW",
            "notConfirmedAdministrativeGap": True,
            "administrativeBoundaryValidated": False,
            "coverageCertified": False,
            "interpretation": "WORLD_COVER_ZONAL_EVIDENCE_AND_CANDIDATE_EVIDENCE_ONLY",
        },
    }
    residual_output_path.write_text(json.dumps({
        "type": "FeatureCollection",
        "name": "lagos-residual-polygon-assessment",
        "features": [residual_assessment],
    }, separators=(",", ":")) + "\n", encoding="utf-8")

    summary = {
        "schemaVersion": SCHEMA_VERSION,
        "assessment": "LAGOS_RESIDUAL_CANDIDATE_EVIDENCE_COMPILATION",
        "stateSourceCode": STATE_CODE,
        "candidateFeatureCount": len(features),
        "fullResidualWorldCover": {
            "product": worldcover_report["worldCover"].get("product"),
            "resolutionMeters": worldcover_report["worldCover"].get("resolutionMeters"),
            "pixelCountInsideResidual": worldcover_lagos.get("worldCoverPixelCountInsideResidual"),
            "classCounts": worldcover_lagos.get("classCounts"),
            "classPercentages": worldcover_lagos.get("classPercentages"),
            "waterWetlandMangrovePixelCount": worldcover_lagos.get("waterWetlandMangrovePixelCount"),
            "waterWetlandMangrovePercent": worldcover_lagos.get("waterWetlandMangrovePercent"),
            "pixelInclusionRule": worldcover_report["worldCover"].get("pixelInclusionRule"),
            "vintage": worldcover_report["interpretation"].get("worldCoverVintage"),
        },
        "candidateArea": {
            "crs": STATE_CRS,
            "sumSquareMeters": geometry_report["metrics"]["candidateAreaSumSquareMeters"],
            "unionSquareMeters": geometry_report["metrics"]["candidateUnionAreaSquareMeters"],
            "shareOfLagosResidualPct": round(100 * candidate_union.area / residual_area, 6) if residual_area else None,
            "outsideLagosResidualSquareMeters": round(outside_area, 3),
        },
        "geometryQuality": geometry_report["metrics"],
        "evidenceCoverage": {
            "sentinel2FeaturesWithValidObservations": optical_sampled,
            "sentinel2FeaturesWithoutValidObservations": len(features) - optical_sampled,
            "sentinel2ValidObservationCoveragePct": distribution(optical_coverage),
            "ndviFeaturesWithObservations": sum(int(evidence["ndvi"][cid].get("sentinel2NdviObservationCount") or 0) > 0 for cid in candidate_ids),
            "ndviMeanDistribution": distribution(ndvi_values),
            "sentinel1FeaturesWithValidObservations": radar_sampled,
            "sentinel1FeaturesWithoutValidObservations": len(features) - radar_sampled,
            "sentinel2WaterShareDistributionPct": distribution(optical_water_share),
            "globalMangroveWatchIntersectingFeatures": features_with_gmw,
            "globalMangroveWatchOverlapAreaSquareMeters": round(mangrove_area, 3),
        },
        "nonAdjudicativeOpticalSignals": {
            "counts": dict(sorted(signals.items())),
            "signalRule": "Descriptive grouping only: high >=70%, low <=30%, mixed otherwise; no land-cover or administrative classification is made.",
        },
        "worldCoverClassCounts": dict(sorted(class_counts.items())),
        "sourceHashes": {
            "candidateGeoJsonSha256": sha256(candidates_path),
            "residualGeoJsonSha256": sha256(residual_path),
            "worldCoverResidualReportSha256": sha256(worldcover_report_path),
            "sentinel2EvidenceGeoJsonSha256": sha256(sentinel2_path),
            "ndviEvidenceGeoJsonSha256": sha256(ndvi_path),
            "sentinel1EvidenceGeoJsonSha256": sha256(sentinel1_path),
            "gmwOverlapGeoJsonSha256": sha256(gmw_path),
        },
        "interpretation": {
            "humanAdjudicationPerformed": False,
            "landCoverClassificationPerformed": False,
            "administrativeBoundaryValidated": False,
            "canonicalGeographyModified": False,
            "serviceZonesModified": False,
            "coverageCertified": False,
            "allCandidatesRetained": True,
            "reviewDisposition": "PENDING_HUMAN_REVIEW",
            "limitations": [
                "The 1,568 features are Lagos non-water WorldCover-derived candidate polygons, not the complete 209.374 km2 residual polygon.",
                "The full residual has 2021 WorldCover zonal statistics only; candidate-level multi-sensor evidence is attached to the 1,568 non-water candidate polygons, not every location in the residual.",
                "Sentinel-2 SCL, NDVI, Sentinel-1 backscatter and mangrove overlap are observations or ecological context, not administrative boundary authority.",
                "Null or missing observations are inconclusive and are not converted to zero.",
                "Optical water-share signals are descriptive triage only, not land-cover classifications.",
                "Candidate geometries are preserved; no repair, dissolve, deletion or canonical boundary replacement is performed.",
            ],
        },
    }
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidates", type=Path, default=Path("artifacts/exact-overlay/nigeria-lga-non-water-review-candidates.geojson"))
    parser.add_argument("--residuals", type=Path, default=Path("artifacts/exact-overlay/nigeria-lga-residual-geometries.geojson"))
    parser.add_argument("--worldcover-report", type=Path, default=Path("artifacts/exact-overlay/nigeria-lga-residual-worldcover-report.json"))
    parser.add_argument("--sentinel2", type=Path, default=Path("artifacts/sentinel2-lagos/lagos-sentinel2-observation-evidence.geojson"))
    parser.add_argument("--ndvi", type=Path, default=Path("artifacts/sentinel2-lagos/lagos-sentinel2-ndvi-evidence.geojson"))
    parser.add_argument("--sentinel1", type=Path, default=Path("artifacts/sentinel1-lagos/lagos-sentinel1-radar-evidence.geojson"))
    parser.add_argument("--gmw", type=Path, default=Path("artifacts/gmw-lagos/gmw-lagos-candidate-overlap.geojson"))
    parser.add_argument("--output", type=Path, default=Path("artifacts/lagos-assessment/lagos-residual-candidate-assessment.geojson"))
    parser.add_argument("--residual-output", type=Path, default=Path("artifacts/lagos-assessment/lagos-residual-polygon-assessment.geojson"))
    parser.add_argument("--summary", type=Path, default=Path("artifacts/lagos-assessment/lagos-residual-candidate-assessment-summary.json"))
    args = parser.parse_args()
    build_assessment(args.candidates, args.residuals, args.worldcover_report, args.sentinel2, args.ndvi,
                     args.sentinel1, args.gmw, args.output, args.residual_output, args.summary)


if __name__ == "__main__":
    main()
