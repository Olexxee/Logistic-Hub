#!/usr/bin/env python3
"""Build a reproducible Sentinel-2 L2A multi-season scene manifest for Lagos residual review.

This is metadata discovery only. It does not download rasters, classify land cover,
modify application data, or certify administrative coverage.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from shapely.geometry import shape
from shapely.ops import transform, unary_union
from pyproj import Transformer

STAC_URL = "https://explorer.digitalearth.africa/stac/"
COLLECTION = "s2_l2a_c1"
CLOUD_LIMIT = 80.0
SEASONS = [
    {"key": "dry_2023_2024", "kind": "dry", "start": "2023-11-01", "end": "2024-02-29"},
    {"key": "wet_2023", "kind": "wet", "start": "2023-06-01", "end": "2023-09-30"},
    {"key": "dry_2024_2025", "kind": "dry", "start": "2024-11-01", "end": "2025-02-28"},
    {"key": "wet_2024", "kind": "wet", "start": "2024-06-01", "end": "2024-09-30"},
    {"key": "dry_2025_2026", "kind": "dry", "start": "2025-11-01", "end": "2026-02-28"},
    {"key": "wet_2025", "kind": "wet", "start": "2025-06-01", "end": "2025-09-30"},
    {"key": "wet_2026", "kind": "wet", "start": "2026-06-01", "end": "2026-09-30"},
]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_geojson(path: Path, state_source_code: str = "LA"):
    payload = json.loads(path.read_text(encoding="utf-8"))
    features = [
        feature for feature in payload.get("features", [])
        if feature.get("properties", {}).get("stateSourceCode") == state_source_code
    ]
    geometries = [shape(feature["geometry"]) for feature in features if feature.get("geometry")]
    if not geometries:
        raise ValueError(f"No {state_source_code} geometries found in {path}")
    return unary_union(geometries), len(features)


def projected_coverage(aoi, footprint) -> float:
    project = Transformer.from_crs("EPSG:4326", "EPSG:32631", always_xy=True).transform
    aoi_m = transform(project, aoi)
    footprint_m = transform(project, footprint)
    if aoi_m.area <= 0:
        return 0.0
    return min(1.0, max(0.0, aoi_m.intersection(footprint_m).area / aoi_m.area))


def item_record(item: Any, aoi) -> dict[str, Any] | None:
    if not item.geometry:
        return None
    footprint = shape(item.geometry)
    if not footprint.intersects(aoi):
        return None
    props = item.properties or {}
    acquired = props.get("datetime") or props.get("start_datetime")
    if not acquired:
        return None
    if hasattr(acquired, "isoformat"):
        acquired = acquired.isoformat().replace("+00:00", "Z")
    else:
        acquired = str(acquired)
    cloud = props.get("eo:cloud_cover")
    if cloud is None:
        cloud = props.get("cloud_cover")
    if cloud is None:
        return None
    cloud = float(cloud)
    if cloud > CLOUD_LIMIT:
        return None
    assets = {}
    for key, asset in item.assets.items():
        assets[key] = {
            "href": asset.href,
            "mediaType": asset.media_type,
            "roles": list(asset.roles or []),
            "title": asset.title,
        }
    return {
        "id": item.id,
        "datetime": acquired,
        "cloudCoverPercent": cloud,
        "platform": props.get("platform"),
        "constellation": props.get("constellation"),
        "mgrsTile": props.get("s2:mgrs_tile") or props.get("mgrs:tile"),
        "processingBaseline": props.get("s2:processing_baseline"),
        "aoiCoverageFraction": round(projected_coverage(aoi, footprint), 6),
        "assets": assets,
    }


def choose_monthly_scenes(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_month: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        month = record["datetime"][:7]
        by_month[month].append(record)
    selected = []
    for month, items in sorted(by_month.items()):
        selected.append(sorted(items, key=lambda row: (row["cloudCoverPercent"], row["datetime"], row["id"]))[0])
    return selected


def build_manifest(residual_path: Path, candidate_path: Path, stac_client) -> dict[str, Any]:
    aoi, residual_feature_count = load_geojson(residual_path)
    _, candidate_feature_count = load_geojson(candidate_path)
    bbox = list(aoi.bounds)
    season_results = []
    all_items: dict[str, dict[str, Any]] = {}

    for season in SEASONS:
        search = stac_client.search(
            collections=[COLLECTION],
            bbox=bbox,
            datetime=f'{season["start"]}/{season["end"]}',
            max_items=1000,
        )
        records = []
        for item in search.items():
            record = item_record(item, aoi)
            if record:
                records.append(record)
                all_items[record["id"]] = record
        selected = choose_monthly_scenes(records)
        season_results.append({
            **season,
            "discoveredSceneCountAfterFilters": len(records),
            "selectedSceneCount": len(selected),
            "selectedScenes": selected,
        })

    return {
        "schemaVersion": "1.0.0",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": {
            "provider": "Digital Earth Africa",
            "catalog": STAC_URL,
            "collection": COLLECTION,
            "product": "Sentinel-2 Level-2A Surface Reflectance Collection 1",
            "license": "Copernicus Sentinel data terms",
            "cloudCoverLimitPercent": CLOUD_LIMIT,
            "selectionRule": "At most one lowest-cloud scene per calendar month, per seasonal window; scene footprint must intersect the residual AOI.",
            "caveat": "eo:cloud_cover is scene-level metadata, not a local cloud estimate over Lagos candidates.",
        },
        "inputs": {
            "residualGeojson": str(residual_path),
            "residualSha256": sha256_file(residual_path),
            "residualFeatureCount": residual_feature_count,
            "candidateGeojson": str(candidate_path),
            "candidateSha256": sha256_file(candidate_path),
            "candidateFeatureCount": candidate_feature_count,
            "aoiBoundsWgs84": bbox,
        },
        "seasonWindows": season_results,
        "uniqueDiscoveredSceneCount": len(all_items),
        "uniqueSelectedSceneCount": sum(row["selectedSceneCount"] for row in season_results),
        "selectedSceneIds": [scene["id"] for row in season_results for scene in row["selectedScenes"]],
        "interpretation": {
            "status": "SCENE_MANIFEST_ONLY",
            "rasterPixelsDownloaded": False,
            "landCoverClassified": False,
            "administrativeBoundaryValidated": False,
            "coverageCertified": False,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--residual", type=Path, default=Path("artifacts/exact-overlay/nigeria-lga-residual-geometries.geojson"))
    parser.add_argument("--candidates", type=Path, default=Path("artifacts/exact-overlay/nigeria-lga-non-water-review-candidates.geojson"))
    parser.add_argument("--output", type=Path, default=Path("artifacts/sentinel2-lagos/sentinel2-scene-manifest.json"))
    args = parser.parse_args()
    if not args.residual.is_file() or not args.candidates.is_file():
        raise SystemExit("Required exact-overlay GeoJSON inputs are missing")

    from pystac_client import Client

    client = Client.open(STAC_URL)
    manifest = build_manifest(args.residual, args.candidates, client)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "status": "SUCCESS",
        "output": str(args.output),
        "uniqueDiscoveredSceneCount": manifest["uniqueDiscoveredSceneCount"],
        "uniqueSelectedSceneCount": manifest["uniqueSelectedSceneCount"],
        "seasonWindows": [
            {"key": row["key"], "discovered": row["discoveredSceneCountAfterFilters"], "selected": row["selectedSceneCount"]}
            for row in manifest["seasonWindows"]
        ],
        "coverageCertified": False,
    }, indent=2))


if __name__ == "__main__":
    main()
