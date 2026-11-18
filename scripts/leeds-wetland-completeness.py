"""Completeness checks for the University of Leeds wetland archive."""

from __future__ import annotations

from pathlib import PurePosixPath

VECTOR_REQUIRED = {
    "wetlandmap.shp",
    "wetlandmap.shx",
    "wetlandmap.dbf",
    "wetlandmap.prj",
}
RASTER_REQUIRED = {"wetlandmap.tif"}


def assess_wetland_map_completeness(member_paths: list[str]) -> dict:
    """Assess actual map payloads; sidecar metadata alone is not a map."""
    present = {PurePosixPath(path).name.casefold() for path in member_paths}
    vector_present = sorted(VECTOR_REQUIRED & present)
    raster_present = sorted(RASTER_REQUIRED & present)
    vector_missing = sorted(VECTOR_REQUIRED - present)
    raster_missing = sorted(RASTER_REQUIRED - present)

    vector_complete = not vector_missing
    raster_complete = not raster_missing
    missing = sorted(set(vector_missing + raster_missing))

    return {
        "status": "COMPLETE" if vector_complete and raster_complete else "INCOMPLETE",
        "vectorPolygonLayerAvailable": vector_complete,
        "rasterLayerAvailable": raster_complete,
        "mapUsableForPolygonReview": vector_complete,
        "expectedVectorPayloads": sorted(VECTOR_REQUIRED),
        "presentVectorPayloads": vector_present,
        "missingVectorPayloads": vector_missing,
        "expectedRasterPayloads": sorted(RASTER_REQUIRED),
        "presentRasterPayloads": raster_present,
        "missingRasterPayloads": raster_missing,
        "missingPayloads": missing,
    }
