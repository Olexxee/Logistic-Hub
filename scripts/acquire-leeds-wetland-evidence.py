#!/usr/bin/env python3
"""Acquire and inventory the University of Leeds southern Nigeria wetland dataset.

Read-only evidence ingestion. Ecological classes are not administrative boundaries.
"""
from __future__ import annotations

import hashlib
import json
import sys
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

import geopandas as gpd
import rasterio

sys.path.insert(0, str(Path(__file__).resolve().parent))
from leeds_wetland_completeness import assess_wetland_map_completeness

URL = "https://archive.researchdata.leeds.ac.uk/1254/1/Wetland_Data.zip"
ROOT = Path("artifacts/leeds-wetland")
ARCHIVE = ROOT / "Wetland_Data.zip"
EXTRACTED = ROOT / "extracted"
MANIFEST = ROOT / "dataset-manifest.json"
MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(URL, headers={"User-Agent": "Logistic-Hub-geospatial-evidence/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response, ARCHIVE.open("wb") as target:
        while chunk := response.read(1024 * 1024):
            target.write(chunk)
            if target.tell() > MAX_ARCHIVE_BYTES:
                raise RuntimeError("Downloaded archive exceeds the 100 MiB safety limit")

    if ARCHIVE.stat().st_size < 1024 or not zipfile.is_zipfile(ARCHIVE):
        raise RuntimeError("Leeds download is too small or is not a valid ZIP archive")

    EXTRACTED.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(ARCHIVE) as archive:
        infos = [item for item in archive.infolist() if not item.is_dir()]
        uncompressed_bytes = sum(item.file_size for item in infos)
        if uncompressed_bytes > MAX_UNCOMPRESSED_BYTES:
            raise RuntimeError("ZIP expands beyond the 2 GiB safety limit")
        for item in infos:
            member_path = PurePosixPath(item.filename)
            if member_path.is_absolute() or ".." in member_path.parts:
                raise RuntimeError(f"Unsafe ZIP member path: {item.filename}")
        bad_member = archive.testzip()
        if bad_member:
            raise RuntimeError(f"ZIP integrity failure: {bad_member}")
        archive.extractall(EXTRACTED)
        members = [
            {"path": item.filename, "sizeBytes": item.file_size}
            for item in sorted(infos, key=lambda entry: entry.filename)
        ]

    completeness = assess_wetland_map_completeness([item["path"] for item in members])

    vector_layers = []
    for path in sorted(EXTRACTED.rglob("*.shp")):
        frame = gpd.read_file(path)
        vector_layers.append({
            "path": str(path.relative_to(ROOT)),
            "featureCount": int(len(frame)),
            "crs": frame.crs.to_string() if frame.crs else None,
            "geometryTypes": sorted(str(value) for value in frame.geometry.geom_type.dropna().unique()),
            "bounds": [float(value) for value in frame.total_bounds],
            "fields": [str(column) for column in frame.columns],
        })

    raster_layers = []
    for path in sorted([*EXTRACTED.rglob("*.tif"), *EXTRACTED.rglob("*.tiff")]):
        with rasterio.open(path) as dataset:
            raster_layers.append({
                "path": str(path.relative_to(ROOT)),
                "crs": dataset.crs.to_string() if dataset.crs else None,
                "width": dataset.width,
                "height": dataset.height,
                "bandCount": dataset.count,
                "dtypes": list(dataset.dtypes),
                "bounds": [float(value) for value in dataset.bounds],
                "transform": [float(value) for value in dataset.transform],
                "nodata": dataset.nodata,
            })

    wetland_vector = next(
        (layer for layer in vector_layers if PurePosixPath(layer["path"]).name.casefold() == "wetlandmap.shp"),
        None,
    )
    if completeness["vectorPolygonLayerAvailable"]:
        polygon_types = {"Polygon", "MultiPolygon"}
        if not wetland_vector or wetland_vector["featureCount"] < 1 or not set(wetland_vector["geometryTypes"]).issubset(polygon_types):
            completeness["vectorPolygonLayerAvailable"] = False
            completeness["mapUsableForPolygonReview"] = False
            completeness["status"] = "INCOMPLETE"
            completeness["vectorInventoryFailure"] = "Expected Wetlandmap shapefile is empty or does not contain polygon geometry"

    if not vector_layers and not raster_layers:
        raise RuntimeError("Archive contains neither readable shapefiles nor GeoTIFF rasters")

    manifest = {
        "source": "University of Leeds Research Data Repository, item 1254",
        "citation": "Garba et al. (2023), Dataset for 'Wetland mapping at 10 m resolution reveals fragmentation in southern Nigeria', https://doi.org/10.5518/1314",
        "license": "CC BY 4.0",
        "sourceUrl": URL,
        "archive": {"path": str(ARCHIVE), "sizeBytes": ARCHIVE.stat().st_size, "sha256": sha256(ARCHIVE)},
        "members": members,
        "datasetCompleteness": completeness,
        "vectorLayers": vector_layers,
        "rasterLayers": raster_layers,
        "administrativeBoundaryAuthority": False,
        "coverageCertification": False,
    }
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "archiveBytes": manifest["archive"]["sizeBytes"],
        "archiveSha256": manifest["archive"]["sha256"],
        "members": len(members),
        "datasetCompleteness": completeness,
        "vectorLayers": vector_layers,
        "rasterLayers": raster_layers,
        "manifest": str(MANIFEST),
        "readOnly": True,
        "coverageCertification": False,
    }, indent=2))


if __name__ == "__main__":
    main()
