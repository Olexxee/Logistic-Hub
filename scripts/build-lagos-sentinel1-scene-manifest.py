#!/usr/bin/env python3
"""Build a reproducible Sentinel-1 RTC scene manifest for Lagos residual review.

Metadata discovery only: this script does not download rasters, classify land cover,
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

from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import transform, unary_union

STAC_URL = "https://explorer.digitalearth.africa/stac/"
COLLECTION = "s1_rtc"
SEASONS = [
    {"key": "dry_2023_2024", "kind": "dry", "start": "2023-11-01", "end": "2024-02-29"},
    {"key": "wet_2023", "kind": "wet", "start": "2023-06-01", "end": "2023-09-30"},
    {"key": "dry_2024_2025", "kind": "dry", "start": "2024-11-01", "end": "2025-02-28"},
    {"key": "wet_2024", "kind": "wet", "start": "2024-06-01", "end": "2024-09-30"},
    {"key": "dry_2025_2026", "kind": "dry", "start": "2025-11-01", "end": "2026-02-28"},
    {"key": "wet_2025", "kind": "wet", "start": "2025-06-01", "end": "2025-09-30"},
    {"key": "wet_2026", "kind": "wet", "start": "2026-06-01", "end": "2026-09-30"},
]
REQUIRED_ASSET_ALIASES = {
    "vv": {"vv"},
    "vh": {"vh"},
    "mask": {"mask"},
}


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


def _normalise_assets(item: Any) -> dict[str, dict[str, Any]]:
    by_key = {str(key).lower(): (key, asset) for key, asset in item.assets.items()}
    result = {}
    for canonical, aliases in REQUIRED_ASSET_ALIASES.items():
        match = next((by_key[key] for key in aliases if key in by_key), None)
        if match is None:
            raise ValueError(f"Sentinel-1 item {item.id} is missing required {canonical} asset")
        original_key, asset = match
        result[canonical] = {
            "key": original_key,
            "href": asset.href,
            "mediaType": asset.media_type,
            "roles": list(asset.roles or []),
            "title": asset.title,
        }
    return result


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
    orbit_state = str(props.get("sat:orbit_state") or "unknown").lower()
    if orbit_state not in {"ascending", "descending"}:
        orbit_state = "unknown"
    relative_orbit = props.get("sat:relative_orbit")
    assets = _normalise_assets(item)
    return {
        "id": item.id,
        "datetime": acquired,
        "orbitState": orbit_state,
        "relativeOrbit": int(relative_orbit) if relative_orbit is not None else None,
        "platform": props.get("platform"),
        "constellation": props.get("constellation"),
        "aoiCoverageFraction": round(projected_coverage(aoi, footprint), 6),
        "assets": assets,
    }


def choose_monthly_scenes(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep one best-footprint acquisition per month and orbit track."""
    groups: dict[tuple[str, str, int | None], list[dict[str, Any]]] = defaultdict(list)
    for record in records:
        month = record["datetime"][:7]
        groups[(month, record["orbitState"], record["relativeOrbit"])].append(record)
    selected = []
    for key, items in sorted(groups.items(), key=lambda pair: (pair[0][0], pair[0][1], pair[0][2] if pair[0][2] is not None else -1)):
        selected.append(sorted(
            items,
            key=lambda row: (-row["aoiCoverageFraction"], row["datetime"], row["id"]),
        )[0])
    return sorted(selected, key=lambda row: (row["datetime"], row["orbitState"], row["relativeOrbit"] or -1, row["id"]))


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
            max_items=5000,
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

    selected = [scene for row in season_results for scene in row["selectedScenes"]]
    return {
        "schemaVersion": "1.0.0",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": {
            "provider": "Digital Earth Africa",
            "catalog": STAC_URL,
            "collection": COLLECTION,
            "product": "Sentinel-1 Radiometric Terrain Corrected Gamma0 backscatter",
            "license": "CC BY 4.0",
            "bands": ["VV", "VH", "MASK"],
            "selectionRule": "At most one highest-AOI-coverage acquisition per calendar month, orbit state and relative orbit, per seasonal window.",
            "caveat": "VV/VH backscatter responds to surface roughness, moisture, vegetation structure and viewing geometry; it is not a deterministic water or land classifier.",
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
        "uniqueSelectedSceneCount": len(selected),
        "selectedSceneIds": [scene["id"] for scene in selected],
        "orbitCoverage": {
            state: sum(1 for scene in selected if scene["orbitState"] == state)
            for state in ("ascending", "descending", "unknown")
        },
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
    parser.add_argument("--output", type=Path, default=Path("artifacts/sentinel1-lagos/sentinel1-scene-manifest.json"))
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
        "orbitCoverage": manifest["orbitCoverage"],
        "seasonWindows": [
            {"key": row["key"], "discovered": row["discoveredSceneCountAfterFilters"], "selected": row["selectedSceneCount"]}
            for row in manifest["seasonWindows"]
        ],
        "coverageCertified": False,
    }, indent=2))


if __name__ == "__main__":
    main()
