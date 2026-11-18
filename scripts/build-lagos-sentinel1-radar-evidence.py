#!/usr/bin/env python3
"""Build candidate-level Sentinel-1 RTC backscatter evidence for Lagos residual review.

Reads public Digital Earth Africa VV/VH/MASK COGs and emits observation metrics only.
No land-cover classification, administrative validation, or canonical data mutation.
"""
from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
from rasterio.features import rasterize
from rasterio.windows import Window, from_bounds
from shapely.geometry import shape


def s3_to_https(href: str) -> str:
    prefix = "s3://deafrica-sentinel-1/"
    if href.startswith(prefix):
        return "https://deafrica-sentinel-1.s3.af-south-1.amazonaws.com/" + href[len(prefix):]
    if href.startswith("https://"):
        return href
    raise ValueError(f"Unsupported Sentinel-1 asset URI: {href}")


def load_lagos_candidates(path: Path) -> tuple[list[dict[str, Any]], list[Any]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    features = [
        feature for feature in payload.get("features", [])
        if feature.get("properties", {}).get("stateSourceCode") == "LA"
        and feature.get("geometry")
    ]
    if not features:
        raise ValueError("No Lagos candidate geometries found")
    ids = []
    geometries = []
    for index, feature in enumerate(features):
        properties = feature.setdefault("properties", {})
        candidate_id = properties.get("candidateId") or f"LA-{index + 1:04d}"
        properties["candidateId"] = candidate_id
        ids.append(properties)
        geometries.append(shape(feature["geometry"]))
    return features, geometries


def valid_backscatter(vv: np.ndarray, vh: np.ndarray, mask: np.ndarray) -> np.ndarray:
    return (
        (mask == 1)
        & np.isfinite(vv)
        & np.isfinite(vh)
        & (vv > 0)
        & (vh > 0)
    )


def summarize_scene_arrays(
    labels: np.ndarray,
    vv: np.ndarray,
    vh: np.ndarray,
    mask: np.ndarray,
    feature_count: int,
) -> dict[int, dict[str, float | int]]:
    valid = valid_backscatter(vv, vh, mask) & (labels > 0)
    valid_labels = labels[valid]
    if valid_labels.size == 0:
        return {}
    valid_vv_db = 10.0 * np.log10(vv[valid].astype(np.float64))
    valid_vh_db = 10.0 * np.log10(vh[valid].astype(np.float64))
    order = np.argsort(valid_labels, kind="stable")
    sorted_labels = valid_labels[order]
    sorted_vv = valid_vv_db[order]
    sorted_vh = valid_vh_db[order]
    boundaries = np.flatnonzero(np.diff(sorted_labels)) + 1
    starts = np.concatenate(([0], boundaries))
    ends = np.concatenate((boundaries, [len(sorted_labels)]))
    result: dict[int, dict[str, float | int]] = {}
    for start, end in zip(starts, ends):
        feature_id = int(sorted_labels[start])
        vv_group = sorted_vv[start:end]
        vh_group = sorted_vh[start:end]
        result[feature_id] = {
            "validPixelCount": int(end - start),
            "vvMedianDb": float(np.median(vv_group)),
            "vhMedianDb": float(np.median(vh_group)),
            "vhMinusVvMedianDb": float(np.median(vh_group - vv_group)),
        }
    return result


def _read_scene_arrays(scene: dict[str, Any], geometries: list[Any]):
    assets = scene["assets"]
    urls = {key: s3_to_https(assets[key]["href"]) for key in ("vv", "vh", "mask")}
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MULTIRANGE="YES"):
        with rasterio.open(urls["vv"]) as vv_ds, rasterio.open(urls["vh"]) as vh_ds, rasterio.open(urls["mask"]) as mask_ds:
            if vv_ds.crs is None or vv_ds.crs.to_epsg() != 4326:
                raise ValueError(f"Expected EPSG:4326 Sentinel-1 VV grid for {scene['id']}, got {vv_ds.crs}")
            for label, dataset in (("VH", vh_ds), ("MASK", mask_ds)):
                if dataset.crs != vv_ds.crs or dataset.transform != vv_ds.transform or dataset.width != vv_ds.width or dataset.height != vv_ds.height:
                    raise ValueError(f"{label} grid does not match VV grid for {scene['id']}")
            bounds = (
                min(g.bounds[0] for g in geometries),
                min(g.bounds[1] for g in geometries),
                max(g.bounds[2] for g in geometries),
                max(g.bounds[3] for g in geometries),
            )
            raw_window = from_bounds(*bounds, transform=vv_ds.transform)
            col_off = max(0, math.floor(raw_window.col_off))
            row_off = max(0, math.floor(raw_window.row_off))
            col_end = min(vv_ds.width, math.ceil(raw_window.col_off + raw_window.width))
            row_end = min(vv_ds.height, math.ceil(raw_window.row_off + raw_window.height))
            if col_end <= col_off or row_end <= row_off:
                return None
            window = Window(col_off, row_off, col_end - col_off, row_end - row_off)
            vv = vv_ds.read(1, window=window, masked=False).astype(np.float32, copy=False)
            vh = vh_ds.read(1, window=window, masked=False).astype(np.float32, copy=False)
            mask = mask_ds.read(1, window=window, masked=False)
            transform = vv_ds.window_transform(window)
    labels = rasterize(
        ((geometry, index + 1) for index, geometry in enumerate(geometries)),
        out_shape=vv.shape,
        transform=transform,
        fill=0,
        all_touched=True,
        dtype="int32",
    )
    return labels, vv, vh, mask


def _distribution(values: list[float]) -> dict[str, float | None]:
    if not values:
        return {"median": None, "p25": None, "p75": None}
    array = np.asarray(values, dtype=np.float64)
    return {
        "median": round(float(np.median(array)), 3),
        "p25": round(float(np.percentile(array, 25)), 3),
        "p75": round(float(np.percentile(array, 75)), 3),
    }


def build_evidence(candidate_path: Path, manifest_path: Path, output_path: Path, summary_path: Path) -> dict[str, Any]:
    features, geometries = load_lagos_candidates(candidate_path)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    scenes_by_window = []
    for season in manifest["seasonWindows"]:
        for scene in season["selectedScenes"]:
            scenes_by_window.append((season["key"], scene))
    if not scenes_by_window:
        raise ValueError("Sentinel-1 manifest contains no selected scenes")

    per_feature_scene_records: list[list[dict[str, Any]]] = [[] for _ in features]
    candidate_pixel_scene_observations = np.zeros(len(features), dtype=np.int64)
    valid_observations = np.zeros(len(features), dtype=np.int64)
    scene_errors: list[dict[str, str]] = []
    processed_scenes = 0

    for season_key, scene in scenes_by_window:
        arrays = _read_scene_arrays(scene, geometries)
        if arrays is None:
            scene_errors.append({"sceneId": scene["id"], "reason": "No overlap with candidate extent"})
            continue
        labels, vv, vh, mask = arrays
        # The candidate denominator is accumulated per scene so slight grid-origin
        # differences do not silently bias observation coverage.
        candidate_pixel_scene_observations += np.bincount(labels.ravel(), minlength=len(features) + 1)[1:len(features) + 1]
        stats = summarize_scene_arrays(labels, vv, vh, mask, len(features))
        for feature_id, record in stats.items():
            index = feature_id - 1
            valid_observations[index] += int(record["validPixelCount"])
            per_feature_scene_records[index].append({
                "season": season_key,
                "date": scene["datetime"][:10],
                "sceneId": scene["id"],
                "orbitState": scene["orbitState"],
                "relativeOrbit": scene["relativeOrbit"],
                "validPixelCount": int(record["validPixelCount"]),
                "vvMedianDb": float(record["vvMedianDb"]),
                "vhMedianDb": float(record["vhMedianDb"]),
                "vhMinusVvMedianDb": float(record["vhMinusVvMedianDb"]),
            })
        processed_scenes += 1

    for index, feature in enumerate(features):
        records = per_feature_scene_records[index]
        pixel_count = int(candidate_pixel_scene_observations[index])
        valid_count = int(valid_observations[index])
        feature["properties"].update({
            "sentinel1CandidatePixelSceneObservations": int(candidate_pixel_scene_observations[index]),
            "sentinel1MeanGridPixelCountPerScene": round(float(candidate_pixel_scene_observations[index]) / processed_scenes, 2) if processed_scenes else None,
            "sentinel1SceneCount": processed_scenes,
            "sentinel1ValidPixelObservations": valid_count,
            "sentinel1ValidObservationCoveragePct": round(100.0 * valid_count / pixel_count, 2) if pixel_count and processed_scenes else None,
            "sentinel1VvMedianDb": _distribution([r["vvMedianDb"] for r in records])["median"],
            "sentinel1VhMedianDb": _distribution([r["vhMedianDb"] for r in records])["median"],
            "sentinel1VhMinusVvMedianDb": _distribution([r["vhMinusVvMedianDb"] for r in records])["median"],
            "sentinel1SeasonalEvidence": [],
            "sentinel1Interpretation": "RADAR_OBSERVATION_EVIDENCE_ONLY",
        })
        seasonal = defaultdict(list)
        for record in records:
            seasonal[(record["season"], record["orbitState"])].append(record)
        for (season_key, orbit_state), rows in sorted(seasonal.items()):
            feature["properties"]["sentinel1SeasonalEvidence"].append({
                "season": season_key,
                "orbitState": orbit_state,
                "sceneCount": len(rows),
                "validPixelObservations": sum(row["validPixelCount"] for row in rows),
                "vvMedianDb": _distribution([row["vvMedianDb"] for row in rows]),
                "vhMedianDb": _distribution([row["vhMedianDb"] for row in rows]),
                "vhMinusVvMedianDb": _distribution([row["vhMinusVvMedianDb"] for row in rows]),
            })

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps({
        "type": "FeatureCollection",
        "name": "lagos-sentinel1-radar-evidence",
        "features": features,
    }, separators=(",", ":")) + "\n", encoding="utf-8")

    sampled = sum(1 for value in candidate_pixel_scene_observations if value > 0)
    covered = sum(1 for value in valid_observations if value > 0)
    summary = {
        "schemaVersion": "1.0.0",
        "source": "Digital Earth Africa s1_rtc",
        "selectedSceneCount": len(scenes_by_window),
        "processedSceneCount": processed_scenes,
        "failedOrNonOverlappingSceneCount": len(scene_errors),
        "candidateFeatureCount": len(features),
        "featuresWithGridSamples": sampled,
        "featuresWithValidRadarObservations": covered,
        "featuresWithoutValidRadarObservations": len(features) - covered,
        "candidatePixelSceneObservations": int(candidate_pixel_scene_observations.sum()),
        "validPixelObservations": int(valid_observations.sum()),
        "sceneErrors": scene_errors,
        "interpretation": {
            "status": "RADAR_OBSERVATION_EVIDENCE_ONLY",
            "backscatterUnits": "dB derived from linear gamma0: 10*log10(linear power)",
            "mask": {"0": "nodata", "1": "valid", "2": "invalid radar shadow"},
            "landCoverClassificationPerformed": False,
            "administrativeBoundaryValidated": False,
            "coverageCertified": False,
        },
    }
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidates", type=Path, default=Path("artifacts/exact-overlay/nigeria-lga-non-water-review-candidates.geojson"))
    parser.add_argument("--manifest", type=Path, default=Path("artifacts/sentinel1-lagos/sentinel1-scene-manifest.json"))
    parser.add_argument("--output", type=Path, default=Path("artifacts/sentinel1-lagos/lagos-sentinel1-radar-evidence.geojson"))
    parser.add_argument("--summary", type=Path, default=Path("artifacts/sentinel1-lagos/lagos-sentinel1-radar-summary.json"))
    args = parser.parse_args()
    build_evidence(args.candidates, args.manifest, args.output, args.summary)


if __name__ == "__main__":
    main()
