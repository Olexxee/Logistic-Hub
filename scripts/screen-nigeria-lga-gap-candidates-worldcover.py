#!/usr/bin/env python3
"""Read-only ESA WorldCover screening for the seven GRID3 Lagos coverage samples.

This is a land-cover context check, not administrative-boundary validation.
It never edits GRID3, canonical geography, or ServiceZone data.
"""
from collections import Counter
import json
import math
import os
import sys

try:
    import rasterio
    from rasterio.windows import Window
except ImportError as error:
    raise SystemExit("Install rasterio before running: python -m pip install rasterio") from error

GRID3_SOURCE_VERSION = (
    "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-"
    "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9"
)
WORLD_COVER_VERSION = "ESA WorldCover 10 m 2021 v200"
WORLD_COVER_TILE = "N06E003"
WORLD_COVER_URL = (
    "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
    "ESA_WorldCover_10m_2021_v200_N06E003_Map.tif"
)
CLASS_LABELS = {
    10: "tree_cover", 20: "shrubland", 30: "grassland", 40: "cropland",
    50: "built_up", 60: "bare_sparse_vegetation", 70: "snow_ice",
    80: "permanent_water", 90: "herbaceous_wetland", 95: "mangroves",
    100: "moss_lichen", 0: "no_data",
}
WATER_WETLAND_CLASSES = {80, 90, 95}
CANDIDATES = [
    {"id": 1, "longitude": 3.42383079, "latitude": 6.49282553},
    {"id": 2, "longitude": 3.47383079, "latitude": 6.49282553},
    {"id": 3, "longitude": 3.52383079, "latitude": 6.49282553},
    {"id": 4, "longitude": 3.57383079, "latitude": 6.49282553},
    {"id": 5, "longitude": 3.42383079, "latitude": 6.54282553},
    {"id": 6, "longitude": 3.62383079, "latitude": 6.54282553},
    {"id": 7, "longitude": 3.47383079, "latitude": 6.59282553},
]


def window_histogram(dataset, longitude, latitude, radius_m):
    row, col = dataset.index(longitude, latitude)
    # WorldCover is EPSG:4326 at approximately 10 m. Convert the requested
    # radius independently in latitude/longitude so the window remains local.
    lat_step_m = abs(dataset.transform.e) * 110574
    lon_step_m = abs(dataset.transform.a) * 111320 * math.cos(math.radians(latitude))
    row_radius = max(1, math.ceil(radius_m / lat_step_m))
    col_radius = max(1, math.ceil(radius_m / lon_step_m))
    row_start = max(0, row - row_radius)
    col_start = max(0, col - col_radius)
    row_stop = min(dataset.height, row + row_radius + 1)
    col_stop = min(dataset.width, col + col_radius + 1)
    window = Window(col_start, row_start, col_stop - col_start, row_stop - row_start)
    values = dataset.read(1, window=window, masked=True).compressed()
    counts = Counter(int(value) for value in values)
    total = sum(counts.values())
    return {
        "radiusMetersApprox": radius_m,
        "widthPixels": int(window.width),
        "heightPixels": int(window.height),
        "validPixels": total,
        "classCounts": {str(code): counts[code] for code in sorted(counts)},
        "classPercentages": {
            CLASS_LABELS.get(code, "unknown"): round(count / total * 100, 2)
            for code, count in sorted(counts.items())
        } if total else {},
        "waterWetlandMangrovePercent": round(
            sum(counts[code] for code in WATER_WETLAND_CLASSES) / total * 100, 2
        ) if total else None,
    }


def main():
    if len(sys.argv) > 1 and sys.argv[1] != GRID3_SOURCE_VERSION:
        raise SystemExit("Candidate coordinates are pinned to a different GRID3 source version")
    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
    os.environ.setdefault("GDAL_HTTP_MULTIRANGE", "YES")

    results = []
    with rasterio.Env():
        with rasterio.open(WORLD_COVER_URL) as dataset:
            if dataset.crs is None or dataset.crs.to_epsg() != 4326:
                raise SystemExit(f"Unexpected WorldCover CRS: {dataset.crs}")
            if dataset.count != 1:
                raise SystemExit(f"Unexpected WorldCover band count: {dataset.count}")
            for candidate in CANDIDATES:
                lon, lat = candidate["longitude"], candidate["latitude"]
                if not (dataset.bounds.left <= lon <= dataset.bounds.right and
                        dataset.bounds.bottom <= lat <= dataset.bounds.top):
                    raise SystemExit(f"Candidate {candidate['id']} is outside the selected raster tile")
                centre = int(next(dataset.sample([(lon, lat)]))[0])
                results.append({
                    **candidate,
                    "centreClassCode": centre,
                    "centreClass": CLASS_LABELS.get(centre, "unknown"),
                    "neighbourhoods": [
                        window_histogram(dataset, lon, lat, 50),
                        window_histogram(dataset, lon, lat, 250),
                        window_histogram(dataset, lon, lat, 1000),
                    ],
                })

    print(json.dumps({
        "reportType": "NIGERIA_LGA_GAP_CANDIDATE_LAND_COVER_SCREEN",
        "outcome": "SCREENED",
        "grid3SourceVersion": GRID3_SOURCE_VERSION,
        "grid3Source": "GRID3 Nigeria Operational Administrative Boundaries",
        "worldCover": {
            "product": WORLD_COVER_VERSION,
            "tile": WORLD_COVER_TILE,
            "url": WORLD_COVER_URL,
            "resolutionMeters": 10,
            "license": "CC-BY-4.0",
            "citation": "Zanaga et al. (2022), ESA WorldCover 10 m 2021 v200, https://doi.org/10.5281/zenodo.7254221",
            "attribution": "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium",
        },
        "classLabels": CLASS_LABELS,
        "waterWetlandMangroveClasses": [80, 90, 95],
        "candidateCount": len(results),
        "candidates": results,
        "interpretation": {
            "screeningOnly": True,
            "waterWetlandClassesAreNotProofOfNonLand": True,
            "nonWaterClassesAreNotProofOfAdministrativeGap": True,
            "classificationAccuracyIsNotPerfect": True,
            "coverageCertified": False,
            "sourceGeometryModified": False,
            "canonicalGeographyModified": False,
            "serviceZonesModified": False,
        },
    }, indent=2))


if __name__ == "__main__":
    main()
