#!/usr/bin/env python3
"""Exact-within-precision GRID3 state-minus-LGA overlay diagnostics.

The output is geometry evidence, not a land-gap classification or legal-boundary
certification. Source polygons are never repaired or modified.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from pyproj import Transformer
from shapely import difference, get_parts, segmentize, set_precision, union_all
from shapely.geometry import shape, mapping
from shapely.ops import transform


PRECISION_GRID_METERS = 0.01
EXPECTED_STATES = 37
EXPECTED_LGAS = 774


def _source_code(properties: dict[str, Any], key: str) -> str:
    value = properties.get(key)
    if value is None or not str(value).strip():
        raise ValueError(f"Missing required source code: {key}")
    return str(value).strip()


def _utm_epsg(longitude: float, latitude: float) -> int:
    zone = max(1, min(60, int((longitude + 180) // 6) + 1))
    return (32600 if latitude >= 0 else 32700) + zone


def _polygonal(geometry):
    if geometry.geom_type not in ("Polygon", "MultiPolygon") or geometry.is_empty:
        raise ValueError(f"Expected non-empty Polygon/MultiPolygon, got {geometry.geom_type}")
    if not geometry.is_valid:
        raise ValueError("Invalid source geometry; refusing automatic repair")
    return geometry


def _feature_summary(geometry) -> dict[str, Any]:
    parts = list(get_parts(geometry)) if not geometry.is_empty else []
    return {
        "areaSquareMeters": round(float(geometry.area), 3),
        "componentCount": len(parts),
        "components": [
            {
                "areaSquareMeters": round(float(part.area), 3),
                "bounds": [round(float(value), 3) for value in part.bounds],
            }
            for part in sorted(parts, key=lambda item: item.area, reverse=True)[:100]
        ],
        "componentsTruncated": len(parts) > 100,
    }


def analyze_feature_collections(states_collection: dict, lgas_collection: dict) -> dict:
    states = states_collection.get("features", [])
    lgas = lgas_collection.get("features", [])
    if len(states) != EXPECTED_STATES or len(lgas) != EXPECTED_LGAS:
        raise ValueError(
            f"Expected {EXPECTED_STATES} states and {EXPECTED_LGAS} LGAs; "
            f"received {len(states)} and {len(lgas)}"
        )

    state_rows = {}
    for feature in states:
        props = feature.get("properties") or {}
        code = _source_code(props, "statecode")
        if code in state_rows:
            raise ValueError(f"Duplicate state source code: {code}")
        state_rows[code] = {
            "name": props.get("statename"),
            "geometry": _polygonal(shape(feature["geometry"])),
        }

    lga_rows = {code: [] for code in state_rows}
    seen_lga_codes = set()
    for feature in lgas:
        props = feature.get("properties") or {}
        code = _source_code(props, "lgacode")
        parent = _source_code(props, "statecode")
        if code in seen_lga_codes:
            raise ValueError(f"Duplicate LGA source code: {code}")
        seen_lga_codes.add(code)
        if parent not in lga_rows:
            raise ValueError(f"LGA {code} has unknown parent state source code {parent}")
        lga_rows[parent].append({
            "code": code,
            "name": props.get("lganame"),
            "geometry": _polygonal(shape(feature["geometry"])),
        })

    results = []
    gap_features = []
    for state_code, state in sorted(state_rows.items()):
        children = lga_rows[state_code]
        if not children:
            raise ValueError(f"State {state_code} has no assigned LGAs")

        # Choose a local UTM CRS from the state centroid. Nigerian states fall
        # in UTM zones 31/32; the derived zone also keeps the script reusable.
        centroid = state["geometry"].centroid
        epsg = _utm_epsg(centroid.x, centroid.y)
        forward = Transformer.from_crs("EPSG:4326", f"EPSG:{epsg}", always_xy=True).transform
        inverse = Transformer.from_crs(f"EPSG:{epsg}", "EPSG:4326", always_xy=True).transform

        projected_state = set_precision(
            _polygonal(transform(forward, segmentize(state["geometry"], max_segment_length=0.005))),
            PRECISION_GRID_METERS,
        )
        projected_lgas = [
            set_precision(_polygonal(transform(forward, segmentize(row["geometry"], max_segment_length=0.005))), PRECISION_GRID_METERS)
            for row in children
        ]
        if not projected_state.is_valid or any(not item.is_valid for item in projected_lgas):
            raise ValueError(f"Precision reduction produced invalid geometry for state {state_code}")

        lga_union = union_all(projected_lgas, grid_size=PRECISION_GRID_METERS)
        gap_geometry = difference(
            projected_state,
            lga_union,
            grid_size=PRECISION_GRID_METERS,
        )
        outside_geometry = difference(
            lga_union,
            projected_state,
            grid_size=PRECISION_GRID_METERS,
        )
        sum_lga_area = sum(item.area for item in projected_lgas)
        overlap_area = max(0.0, sum_lga_area - lga_union.area)

        if not gap_geometry.is_empty:
            gap_wgs84 = transform(inverse, gap_geometry)
            gap_features.append({
                "type": "Feature",
                "properties": {
                    "stateSourceCode": state_code,
                    "stateName": state["name"],
                    "projection": f"EPSG:{epsg}",
                    "precisionGridMeters": PRECISION_GRID_METERS,
                    "areaSquareMeters": round(float(gap_geometry.area), 3),
                    "interpretation": "UNCLASSIFIED_STATE_MINUS_LGA_RESIDUAL",
                },
                "geometry": mapping(gap_wgs84),
            })

        results.append({
            "stateSourceCode": state_code,
            "stateName": state["name"],
            "lgaCount": len(children),
            "projectedCrs": f"EPSG:{epsg}",
            "precisionGridMeters": PRECISION_GRID_METERS,
            "stateArea": _feature_summary(projected_state),
            "lgaUnionArea": round(float(lga_union.area), 3),
            "lgaAreaSumBeforeUnion": round(float(sum_lga_area), 3),
            "lgaInteriorOverlapArea": round(float(overlap_area), 3),
            "stateMinusLgaResidual": _feature_summary(gap_geometry),
            "lgaUnionOutsideState": _feature_summary(outside_geometry),
            "overlayValid": bool(gap_geometry.is_valid and outside_geometry.is_valid and lga_union.is_valid),
        })

    return {
        "reportType": "GRID3_STATE_MINUS_LGA_EXACT_OVERLAY_DIAGNOSTIC",
        "outcome": "OVERLAY_COMPLETED",
        "sourceCounts": {"states": len(states), "lgas": len(lgas)},
        "precisionModel": {
            "gridSizeMeters": PRECISION_GRID_METERS,
            "method": "Shapely/GEOS fixed-precision overlay with set_precision and grid_size",
            "projection": "Per-state UTM zone derived from state centroid; EPSG:326xx north / 327xx south",
            "sourceCrs": "EPSG:4326",
        },
        "counts": {
            "statesProcessed": len(results),
            "statesWithResidualArea": sum(1 for row in results if row["stateMinusLgaResidual"]["areaSquareMeters"] > 0),
            "statesWithLgaOutsideParent": sum(1 for row in results if row["lgaUnionOutsideState"]["areaSquareMeters"] > 0),
            "statesWithLgaInteriorOverlap": sum(1 for row in results if row["lgaInteriorOverlapArea"] > 0),
            "residualComponents": sum(row["stateMinusLgaResidual"]["componentCount"] for row in results),
        },
        "states": results,
        "residualGeoJson": {"type": "FeatureCollection", "features": gap_features},
        "interpretation": {
            "exactWithinDeclaredPrecision": True,
            "landGapClassification": False,
            "coverageCertified": False,
            "sourceGeometryModified": False,
            "canonicalGeographyModified": False,
            "serviceZonesModified": False,
            "limitations": [
                "State-minus-LGA residuals include water, coastline, islands, source-layer mismatch and any actual uncovered land; this operation cannot distinguish them.",
                "The result is exact only relative to the chosen projected CRS and 0.01 metre fixed-precision grid.",
                "Per-state UTM projection and fixed precision are engineering choices, not legal survey accuracy.",
                "GRID3 is operational reference data, not a gazetted legal boundary source.",
                "No source geometry is repaired, snapped in storage, simplified or written back.",
            ],
        },
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--states", required=True, type=Path)
    parser.add_argument("--lgas", required=True, type=Path)
    parser.add_argument("--json-output", type=Path)
    parser.add_argument("--geojson-output", type=Path)
    args = parser.parse_args()

    report = analyze_feature_collections(
        json.loads(args.states.read_text(encoding="utf-8")),
        json.loads(args.lgas.read_text(encoding="utf-8")),
    )
    serialized = json.dumps(report, indent=2)
    if args.json_output:
        args.json_output.write_text(serialized + "\n", encoding="utf-8")
    if args.geojson_output:
        args.geojson_output.write_text(
            json.dumps(report["residualGeoJson"], separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
    print(serialized)


if __name__ == "__main__":
    main()
