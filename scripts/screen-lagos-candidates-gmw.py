#!/usr/bin/env python3
"""Screen Lagos non-water residual candidates against GMW 2025 mangrove extent.

This is ecological context only. It does not adjudicate or modify administrative
boundaries, canonical geography, or operational service zones.
"""
from __future__ import annotations

import gzip
import hashlib
import json
import urllib.request
import tempfile
from pathlib import Path

import geopandas as gpd
import pandas as pd
import pyogrio
from shapely.geometry import box

SOURCE_URL = "https://zenodo.org/records/21346457/files/gmw_v4112_2025_mng_ext_cntry_info_vec.gpkg.gz?download=1"
SOURCE_DOI = "https://doi.org/10.5281/zenodo.21346457"
EXPECTED_MD5 = "ad1dda154bd21ad14b3cdf6baf3143ed"
MAX_COMPRESSED_BYTES = 250 * 1024 * 1024
MAX_EXPANDED_BYTES = 4 * 1024 * 1024 * 1024
OUTPUT_DIR = Path("artifacts/gmw-lagos")
SOURCE_DIR = Path(tempfile.gettempdir()) / "logistic-hub-gmw-source"
SOURCE_GZIP = SOURCE_DIR / "gmw-2025.gpkg.gz"
SOURCE_GPKG = SOURCE_DIR / "gmw-2025.gpkg"
CANDIDATE_FILE = Path("artifacts/exact-overlay/nigeria-lga-non-water-review-candidates.geojson")
RESIDUAL_FILE = Path("artifacts/exact-overlay/nigeria-lga-residual-geometries.geojson")
OVERLAP_FILE = OUTPUT_DIR / "gmw-lagos-candidate-overlap.geojson"
REPORT_FILE = OUTPUT_DIR / "gmw-lagos-candidate-screening-report.json"


def file_digest(path: Path, algorithm: str) -> str:
    digest = hashlib.new(algorithm)
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download_source() -> None:
    request = urllib.request.Request(
        SOURCE_URL,
        headers={"User-Agent": "Logistic-Hub-geospatial-evidence/1.0"},
    )
    with urllib.request.urlopen(request, timeout=180) as response, SOURCE_GZIP.open("wb") as target:
        while chunk := response.read(1024 * 1024):
            target.write(chunk)
            if target.tell() > MAX_COMPRESSED_BYTES:
                raise RuntimeError("GMW download exceeds the 250 MiB compressed safety limit")

    actual_md5 = file_digest(SOURCE_GZIP, "md5")
    if actual_md5 != EXPECTED_MD5:
        raise RuntimeError(f"GMW source MD5 mismatch: expected {EXPECTED_MD5}, got {actual_md5}")


def expand_source() -> None:
    expanded = 0
    with gzip.open(SOURCE_GZIP, "rb") as source, SOURCE_GPKG.open("wb") as target:
        while chunk := source.read(1024 * 1024):
            expanded += len(chunk)
            if expanded > MAX_EXPANDED_BYTES:
                raise RuntimeError("GMW GeoPackage exceeds the 4 GiB expansion safety limit")
            target.write(chunk)

    with SOURCE_GPKG.open("rb") as source:
        if source.read(16) != b"SQLite format 3\x00":
            raise RuntimeError("Expanded GMW file is not a valid SQLite/GeoPackage container")


def load_lagos_candidates() -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    if not CANDIDATE_FILE.is_file() or not RESIDUAL_FILE.is_file():
        raise RuntimeError("Exact-overlay evidence artifact is missing required GeoJSON files")

    candidates = gpd.read_file(CANDIDATE_FILE)
    residuals = gpd.read_file(RESIDUAL_FILE)
    if candidates.crs is None or residuals.crs is None:
        raise RuntimeError("Candidate or residual GeoJSON is missing CRS metadata")
    candidates = candidates.to_crs("EPSG:4326")
    residuals = residuals.to_crs("EPSG:4326")
    candidates = candidates[candidates["stateSourceCode"] == "LA"].copy()
    residuals = residuals[residuals["stateSourceCode"] == "LA"].copy()
    if candidates.empty or residuals.empty:
        raise RuntimeError("Lagos residual or non-water candidate features were not found")

    candidates = candidates[candidates.geometry.notna() & ~candidates.geometry.is_empty].copy()
    candidates.geometry = candidates.geometry.make_valid()
    candidates["candidateFeatureIndex"] = range(len(candidates))
    return candidates, residuals


def screen_candidate_geometries(candidates: gpd.GeoDataFrame, mangrove_geometry) -> gpd.GeoDataFrame:
    """Return candidate/mangrove intersections; inputs must share EPSG:4326."""
    if candidates.crs is None or candidates.crs.to_epsg() != 4326:
        raise ValueError("Candidate geometries must use EPSG:4326")
    mangrove = gpd.GeoDataFrame(
        {"gmwSourceLayerCount": [1]}, geometry=[mangrove_geometry], crs="EPSG:4326"
    )
    return gpd.overlay(
        candidates[["candidateFeatureIndex", "pixelCount", "geometry"]],
        mangrove,
        how="intersection",
        keep_geom_type=True,
        make_valid=True,
    )


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    SOURCE_DIR.mkdir(parents=True, exist_ok=True)
    download_source()
    expand_source()

    candidates, residuals = load_lagos_candidates()
    candidate_bounds = tuple(float(value) for value in candidates.total_bounds)
    candidate_envelope = box(*candidate_bounds)

    layer_inventory = []
    gmw_frames = []
    next_feature_index = 0
    for layer_name, geometry_type in pyogrio.list_layers(SOURCE_GPKG):
        layer_name = str(layer_name)
        geometry_type = str(geometry_type or "")
        layer_inventory.append({"layer": layer_name, "geometryType": geometry_type})
        if "POLYGON" not in geometry_type.upper():
            continue

        frame = gpd.read_file(
            SOURCE_GPKG,
            layer=layer_name,
            bbox=candidate_bounds,
            engine="pyogrio",
        )
        if frame.empty:
            continue
        if frame.crs is None or frame.crs.to_epsg() != 4326:
            raise RuntimeError(f"GMW layer {layer_name} is not in EPSG:4326")
        frame = frame.to_crs("EPSG:4326")
        frame = frame[frame.geometry.notna() & ~frame.geometry.is_empty].copy()
        frame.geometry = frame.geometry.make_valid()
        frame = frame[frame.geometry.intersects(candidate_envelope)].copy()
        if frame.empty:
            continue
        frame = frame[["geometry"]].copy()
        frame["gmwSourceLayer"] = layer_name
        frame["gmwFeatureIndex"] = range(next_feature_index, next_feature_index + len(frame))
        next_feature_index += len(frame)
        gmw_frames.append(frame)

    if not gmw_frames:
        raise RuntimeError("No GMW polygon features intersect the Lagos candidate extent")

    gmw = gpd.GeoDataFrame(
        pd.concat(gmw_frames, ignore_index=True),
        geometry="geometry",
        crs="EPSG:4326",
    )
    gmw_union = gmw.geometry.union_all()
    overlap = screen_candidate_geometries(candidates, gmw_union)

    candidates_projected = candidates.to_crs("EPSG:32631")
    overlap_projected = overlap.to_crs("EPSG:32631") if not overlap.empty else overlap
    candidate_area = float(candidates_projected.geometry.area.sum())
    overlap_area = float(overlap_projected.geometry.area.sum()) if not overlap.empty else 0.0
    matched_candidate_ids = (
        set(int(value) for value in overlap["candidateFeatureIndex"].unique())
        if not overlap.empty else set()
    )
    matched_candidates = candidates[candidates["candidateFeatureIndex"].isin(matched_candidate_ids)]

    if not overlap.empty:
        overlap.to_crs("EPSG:4326").to_file(OVERLAP_FILE, driver="GeoJSON")
    else:
        OVERLAP_FILE.write_text(
            json.dumps({"type": "FeatureCollection", "features": []}) + "\n",
            encoding="utf-8",
        )

    report = {
        "source": {
            "name": "Global Mangrove Watch",
            "version": "4.1.12",
            "year": 2025,
            "doi": SOURCE_DOI,
            "url": SOURCE_URL,
            "license": "CC BY 4.0",
            "attribution": "Global Mangrove Watch (2026), version 4.1.12; Bunting et al. and GMW partner institutions; Zenodo DOI 10.5281/zenodo.21346457.",
            "expectedMd5": EXPECTED_MD5,
            "actualMd5": file_digest(SOURCE_GZIP, "md5"),
            "sha256": file_digest(SOURCE_GZIP, "sha256"),
            "compressedBytes": SOURCE_GZIP.stat().st_size,
            "expandedBytes": SOURCE_GPKG.stat().st_size,
            "pixelSpacingMeters": 30,
        },
        "inputEvidence": {
            "candidateFile": str(CANDIDATE_FILE),
            "candidateSha256": file_digest(CANDIDATE_FILE, "sha256"),
            "residualFile": str(RESIDUAL_FILE),
            "residualSha256": file_digest(RESIDUAL_FILE, "sha256"),
            "stateSourceCode": "LA",
            "candidateBoundsWgs84": list(candidate_bounds),
            "lagosResidualFeatureCount": int(len(residuals)),
            "lagosResidualAreaSquareMeters": float(residuals.to_crs("EPSG:32631").geometry.area.sum()),
        },
        "sourceLayers": layer_inventory,
        "screening": {
            "candidateFeatureCount": int(len(candidates)),
            "candidatePixelCount": int(candidates["pixelCount"].sum()),
            "gmwPolygonFeatureCountInCandidateExtent": int(len(gmw)),
            "candidateFeaturesIntersectingGmw": int(len(matched_candidate_ids)),
            "pixelCountInFeaturesWithAnyGmwIntersection": int(matched_candidates["pixelCount"].sum()),
            "pixelCountMetricNote": "Counts all candidate pixel centres in each connected candidate feature with any GMW overlap; it does not count only the intersecting portion.",
            "intersectionFeatureCount": int(len(overlap)),
            "intersectionAreaSquareMeters": overlap_area,
            "candidateAreaSquareMeters": candidate_area,
            "intersectionAreaShareOfCandidateArea": overlap_area / candidate_area if candidate_area else 0.0,
        },
        "interpretation": {
            "evidenceRole": "ECOLOGICAL_MANGROVE_SCREENING_ONLY",
            "notAdministrativeBoundaryAuthority": True,
            "notConfirmedAdministrativeGap": True,
            "notServiceZoneGeometry": True,
            "coverageCertified": False,
            "warning": "GMW mangrove overlap is ecological context, not proof of a wetland, legal boundary, land ownership, or administrative omission. No overlap does not prove dry or developed land.",
        },
        "outputs": {
            "overlapGeoJson": str(OVERLAP_FILE),
            "report": str(REPORT_FILE),
        },
    }
    REPORT_FILE.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
