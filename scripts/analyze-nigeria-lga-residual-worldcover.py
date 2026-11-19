#!/usr/bin/env python3
"""Full-polygon ESA WorldCover zonal statistics for GRID3 residual geometries.

Counts WorldCover pixel centres inside each residual polygon. This is land-cover
context only: it does not certify land gaps or administrative boundaries.
"""
from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
import math
import os
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
from rasterio.errors import RasterioIOError
from rasterio.features import geometry_mask, shapes
from rasterio.windows import Window, from_bounds, intersection, transform as window_transform
from shapely.geometry import box, mapping, shape

WORLD_COVER_VERSION = "ESA WorldCover 10 m 2021 v200"
WORLD_COVER_BASE_URL = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
    "ESA_WorldCover_10m_2021_v200_{tile}_Map.tif"
)
CLASS_LABELS = {
    10: "tree_cover", 20: "shrubland", 30: "grassland", 40: "cropland",
    50: "built_up", 60: "bare_sparse_vegetation", 70: "snow_ice",
    80: "permanent_water", 90: "herbaceous_wetland", 95: "mangroves",
    100: "moss_lichen", 0: "no_data",
}
WATER_WETLAND_CLASSES = {80, 90, 95}
NON_WATER_REVIEW_CLASSES = {10, 20, 30, 40, 50, 60, 100}


def _tile_name(longitude: float, latitude: float) -> str:
    lon_base = math.floor(longitude / 3) * 3
    lat_base = math.floor(latitude / 3) * 3
    return f"{'N' if lat_base >= 0 else 'S'}{abs(lat_base):02d}{'E' if lon_base >= 0 else 'W'}{abs(lon_base):03d}"


def _tiles_for_bounds(bounds: tuple[float, float, float, float]) -> list[str]:
    min_lon, min_lat, max_lon, max_lat = bounds
    # A polygon ending exactly on a 3-degree tile edge does not need the tile
    # on the far side merely to represent its zero-area boundary.
    max_lon_inner = max(min_lon, max_lon - 1e-10)
    max_lat_inner = max(min_lat, max_lat - 1e-10)
    names = set()
    lon = math.floor(min_lon / 3) * 3
    while lon <= max_lon_inner:
        lat = math.floor(min_lat / 3) * 3
        while lat <= max_lat_inner:
            names.add(_tile_name(lon + 0.5, lat + 0.5))
            lat += 3
        lon += 3
    return sorted(names)


def _tile_url(tile: str) -> str:
    return WORLD_COVER_BASE_URL.format(tile=tile)


def _window_for_geometry(dataset, geometry):
    minx, miny, maxx, maxy = geometry.bounds
    raw = from_bounds(minx, miny, maxx, maxy, transform=dataset.transform)
    rounded = raw.round_offsets(op="floor").round_lengths(op="ceil")
    return intersection(rounded, Window(0, 0, dataset.width, dataset.height))


def _count_geometry_in_dataset(dataset, geometry) -> Counter:
    if dataset.crs is None or dataset.crs.to_epsg() != 4326:
        raise ValueError(f"Unexpected WorldCover CRS: {dataset.crs}")
    if dataset.count != 1:
        raise ValueError(f"Unexpected WorldCover band count: {dataset.count}")
    window = _window_for_geometry(dataset, geometry)
    if window.width <= 0 or window.height <= 0:
        return Counter()
    values = dataset.read(1, window=window)
    inside = geometry_mask(
        [geometry.__geo_interface__],
        out_shape=values.shape,
        transform=window_transform(window, dataset.transform),
        all_touched=False,
        invert=True,
    )
    return Counter(int(value) for value in values[inside])


def _extract_land_cover_review_candidates(dataset, geometry, state_code: str, state_name: str) -> list[dict[str, Any]]:
    """Polygonize non-water WorldCover pixel clusters for manual GIS review."""
    window = _window_for_geometry(dataset, geometry)
    if window.width <= 0 or window.height <= 0:
        return []
    values = dataset.read(1, window=window)
    transform_for_window = window_transform(window, dataset.transform)
    inside = geometry_mask(
        [geometry.__geo_interface__],
        out_shape=values.shape,
        transform=transform_for_window,
        all_touched=False,
        invert=True,
    )
    candidate_mask = inside & np.isin(values, list(NON_WATER_REVIEW_CLASSES))
    pixel_area_degrees = abs(dataset.transform.a * dataset.transform.e)
    features = []
    for raw_geometry, raw_value in shapes(
        values,
        mask=candidate_mask,
        transform=transform_for_window,
        connectivity=4,
    ):
        class_code = int(raw_value)
        if class_code not in NON_WATER_REVIEW_CLASSES:
            continue
        pixel_geometry = shape(raw_geometry)
        clipped_geometry = pixel_geometry.intersection(geometry)
        if clipped_geometry.is_empty or clipped_geometry.area <= 0:
            continue
        pixel_count = max(1, round(pixel_geometry.area / pixel_area_degrees))
        features.append({
            "type": "Feature",
            "properties": {
                "stateSourceCode": state_code,
                "stateName": state_name,
                "worldCoverClassCode": class_code,
                "worldCoverClass": CLASS_LABELS.get(class_code, "unknown"),
                "pixelCount": pixel_count,
                "interpretation": "NON_WATER_LAND_COVER_REVIEW_CANDIDATE",
                "notConfirmedAdministrativeGap": True,
            },
            "geometry": mapping(clipped_geometry),
        })
    return features


def analyze_residuals(collection: dict[str, Any], residual_sha256: str, review_features: list | None = None) -> dict[str, Any]:
    review_features = review_features if review_features is not None else []
    if collection.get("type") != "FeatureCollection":
        raise ValueError("Residual input must be a GeoJSON FeatureCollection")
    features = collection.get("features")
    if not isinstance(features, list) or not features:
        raise ValueError("Residual GeoJSON contains no features")

    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
    os.environ.setdefault("GDAL_HTTP_MULTIRANGE", "YES")

    feature_reports = []
    tile_cache = {}
    for feature in features:
        properties = feature.get("properties") or {}
        state_code = str(properties.get("stateSourceCode") or "").strip()
        state_name = str(properties.get("stateName") or "").strip()
        if not state_code or not state_name or not feature.get("geometry"):
            raise ValueError("Every residual feature must have stateSourceCode, stateName and geometry")
        geometry = shape(feature["geometry"])
        if geometry.is_empty or not geometry.is_valid:
            raise ValueError(f"Invalid or empty residual geometry for {state_code}")
        if geometry.geom_type not in ("Polygon", "MultiPolygon"):
            raise ValueError(f"Unexpected residual geometry type for {state_code}: {geometry.geom_type}")
        if geometry.bounds[0] < -180 or geometry.bounds[2] > 180 or geometry.bounds[1] < -90 or geometry.bounds[3] > 90:
            raise ValueError(f"Residual geometry for {state_code} is not WGS84 longitude/latitude")

        tile_reports = []
        total_counts = Counter()
        for tile in _tiles_for_bounds(geometry.bounds):
            # Open the authoritative 3x3-degree COG tile and count only pixel
            # centres inside the residual polygon.
            if tile not in tile_cache:
                try:
                    tile_cache[tile] = rasterio.open(_tile_url(tile))
                except RasterioIOError as error:
                    raise RuntimeError(f"Could not read required WorldCover tile {tile}") from error
            dataset = tile_cache[tile]
            tile_box = box(dataset.bounds.left, dataset.bounds.bottom, dataset.bounds.right, dataset.bounds.top)
            clipped = geometry.intersection(tile_box)
            if clipped.is_empty:
                continue
            counts = _count_geometry_in_dataset(dataset, geometry)
            review_features.extend(_extract_land_cover_review_candidates(dataset, geometry, state_code, state_name))
            total_counts.update(counts)
            tile_reports.append({
                "tile": tile,
                "url": _tile_url(tile),
                "pixelCountInsideResidual": sum(counts.values()),
                "classCounts": {str(code): counts[code] for code in sorted(counts)},
            })

        pixel_total = sum(total_counts.values())
        class_counts = {
            str(code): total_counts[code] for code in sorted(total_counts)
        }
        class_percentages = {
            CLASS_LABELS.get(code, f"unknown_{code}"): round(count / pixel_total * 100, 4)
            for code, count in sorted(total_counts.items())
        } if pixel_total else {}
        water_pixels = sum(total_counts[code] for code in WATER_WETLAND_CLASSES)
        feature_reports.append({
            "stateSourceCode": state_code,
            "stateName": state_name,
            "residualAreaSquareMetersFromOverlay": properties.get("areaSquareMeters"),
            "residualGeometryType": geometry.geom_type,
            "residualBoundsWgs84": [round(value, 8) for value in geometry.bounds],
            "worldCoverPixelCountInsideResidual": pixel_total,
            "classCounts": class_counts,
            "classPercentages": class_percentages,
            "waterWetlandMangrovePixelCount": water_pixels,
            "waterWetlandMangrovePercent": round(water_pixels / pixel_total * 100, 4) if pixel_total else None,
            "tiles": tile_reports,
        })

    for dataset in tile_cache.values():
        dataset.close()

    all_counts = Counter()
    for report in feature_reports:
        all_counts.update({int(code): count for code, count in report["classCounts"].items()})
    all_total = sum(all_counts.values())
    water_total = sum(all_counts[code] for code in WATER_WETLAND_CLASSES)
    return {
        "reportType": "GRID3_LGA_RESIDUAL_FULL_POLYGON_WORLDCOVER_ZONAL_ANALYSIS",
        "outcome": "ZONAL_ANALYSIS_COMPLETED",
        "residualGeoJsonSha256": residual_sha256,
        "worldCover": {
            "product": WORLD_COVER_VERSION,
            "resolutionMeters": 10,
            "license": "CC-BY-4.0",
            "citation": "Zanaga et al. (2022), ESA WorldCover 10 m 2021 v200, https://doi.org/10.5281/zenodo.7254221",
            "attribution": "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium",
            "pixelInclusionRule": "Pixel centre must fall inside residual polygon (all_touched=false)",
            "classLabels": CLASS_LABELS,
        },
        "featureCount": len(feature_reports),
        "nonWaterReviewCandidateFeatureCount": len(review_features),
        "nonWaterReviewCandidatePixelCount": sum(feature["properties"]["pixelCount"] for feature in review_features),
        "totalPixelCountInsideResiduals": all_total,
        "aggregateClassCounts": {str(code): all_counts[code] for code in sorted(all_counts)},
        "aggregateClassPercentages": {
            CLASS_LABELS.get(code, f"unknown_{code}"): round(count / all_total * 100, 4)
            for code, count in sorted(all_counts.items())
        } if all_total else {},
        "aggregateWaterWetlandMangrovePercent": round(water_total / all_total * 100, 4) if all_total else None,
        "features": feature_reports,
        "interpretation": {
            "fullPolygonZonalStatistics": True,
            "landGapClassification": False,
            "coverageCertified": False,
            "administrativeBoundaryAuthority": False,
            "worldCoverVintage": "2021",
            "limitations": [
                "This counts 10 m WorldCover pixel centres inside each full residual polygon; it is not a cadastral or legal land mask.",
                "WorldCover is a 2021 land-cover classification and can misclassify narrow shorelines, tidal areas, wetlands, reclaimed land and mixed pixels.",
                "Pixel counts are not reported as square metres because geographic pixel ground area varies with latitude.",
                "A non-water land-cover class does not prove an administrative gap; a water/wetland class does not prove that the area is legally outside an LGA.",
                "The analysis does not modify source geometry, canonical geography or operational ServiceZones.",
            ],
        },
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--residuals", required=True, type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--review-geojson-output", type=Path)
    args = parser.parse_args()
    raw = args.residuals.read_bytes()
    review_features = []
    report = analyze_residuals(json.loads(raw), hashlib.sha256(raw).hexdigest(), review_features)
    serialized = json.dumps(report, indent=2)
    if args.output:
        args.output.write_text(serialized + "\n", encoding="utf-8")
    if args.review_geojson_output:
        args.review_geojson_output.write_text(
            json.dumps({"type": "FeatureCollection", "features": review_features}, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
    print(serialized)


if __name__ == "__main__":
    main()
