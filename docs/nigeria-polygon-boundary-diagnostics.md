# Nigeria three-source polygon boundary diagnostics

This read-only command compares State boundaries from GRID3, OCHA COD-AB, and the UN-catalogued OSGOF GeoJSON. GRID3 and OCHA provide 37 State features each. OSGOF provides LGA polygons, so its State outline is reconstructed by grouping features on `adm1nm` and `adm1cd` and cancelling exact shared edges.

## Run

```powershell
npm run test:nigeria-polygon-boundary-diagnostics
npm run db:diagnose:nigeria-polygon-boundaries
```

Optional input/output overrides use `--grid3=`, `--ocha=`, `--osgof=`, and `--output=`.

OCHA State identity supports both `adm1_en` and `adm1_name` (COD-AB v01); the State code is read from `adm1_pcode`.

OSGOF State identity uses `adm1nm` and checks `adm1cd` consistency within each State group. Two verified source-label variants are handled only in the OSGOF resolver: `Akwa lbom` maps to canonical State identity `Akwa Ibom`, and `Nassarawa` maps to `Nasarawa`. The report preserves the original OSGOF label and code and records the exact normalization rule. These aliases do not alter LGA names or the source GeoJSON. Any unrecognized State label remains unmatched and causes the 37-State inventory check to fail.

## Method and limits

Coordinates are projected from EPSG:4326 to EPSG:6933. Each external edge is sampled at intervals no larger than 250 m. A spatial index estimates directed nearest-boundary distances, reporting median, 95th percentile, maximum sampled distance, share within 500 m, and symmetric sampled Hausdorff distance.

OSGOF dissolving uses exact shared-edge cancellation after endpoint quantization to 1 mm in projected metres. This can leave internal edges where adjacent LGA polygons use different vertex segmentation. The report exposes repeated/candidate edge counts and flags this caveat; the outline must be visually/topologically inspected before interpretation.

These are boundary-proximity diagnostics, not polygon overlay, legal boundary determination, or evidence that any one source is correct. GRID3/OCHA provenance may overlap. OSGOF lineage remains unverified. No decisions, mappings, canonical geography, ServiceZones, or database records are changed.
