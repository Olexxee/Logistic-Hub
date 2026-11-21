# SB-02E — GRID3 to canonical geography identity mapping

## Reconciliation pipeline (read-only)

The reconciliation candidate generator is implemented in `src/modules/geography/nigeria-boundary-crosswalk.js` and is invoked with:

```bash
npm run db:reconcile:nigeria-boundary-crosswalk
```

It reads the downloaded GRID3 State/LGA GeoJSON and manifest from `data/reference/nigeria/`, the checked-in canonical geography snapshot, and an explicit JSON crosswalk (default path: `data/reference/nigeria/grid3-canonical-crosswalk.json`). The crosswalk file is deliberately not committed with guessed mappings.

### Crosswalk contract

The crosswalk must bind to the exact GRID3 file hashes and canonical snapshot version:

```json
{
  "schemaVersion": 1,
  "source": {
    "sourceKey": "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES",
    "sourceVersion": "<states-sha256>-<lgas-sha256>"
  },
  "canonical": { "version": "2026.06" },
  "mappings": [
    {
      "level": "STATE",
      "sourceFeatureId": "<exact GRID3 uniq_id/FID/OBJECTID>",
      "sourceCode": "<exact GRID3 statecode>",
      "canonicalSourceId": "<canonical state sourceId>",
      "canonicalCode": "<canonical state code>",
      "evidence": {
        "sourceUrl": "<authoritative crosswalk URL>",
        "reference": "<document/table/record locator>",
        "retrievedAt": "YYYY-MM-DD",
        "method": "documented-code-crosswalk"
      }
    }
  ]
}
```

LGA rows use `level: "LGA"`, exact `sourceFeatureId` and `sourceCode`, canonical LGA `sourceId` and `code`. Each LGA mapping is checked against the canonical State mapped from its GRID3 parent State feature.

### Safety behaviour

- Feature IDs and codes are exact, source-local keys. No fuzzy names, normalized names, list order, assumed code transformations, or name-based candidate matches are used.
- Names appear only as reviewer-facing labels.
- The crosswalk must match the exact imported GRID3 file hashes and canonical snapshot version.
- Missing rows, duplicate source or canonical targets, unknown IDs, mismatched source codes, incomplete evidence, and parent State inconsistencies fail the report.
- A successful result is only `READY_FOR_HUMAN_REVIEW`; it is not an approval and does not write to Prisma.
- This command does not seed mapping tables, approve mappings, modify canonical geography, or touch ServiceZones.

## External source governance

OCHA describes COD-AB as administrative boundary datasets accompanied by gazetteers/P-codes; P-codes uniquely identify places independently of name variations. The Nigeria COD-AB is published on HDX and its metadata should be reviewed for the precise release, fields, license and lineage before any P-code is used as evidence. A P-code must not be presumed equivalent to a GRID3 `statecode`/`lgacode` or the canonical `NG...` IDs without a documented crosswalk.

References:
- OCHA COD-AB overview: https://humanitarian.atlassian.net/wiki/spaces/imtoolbox/pages/2557378679
- OCHA COD FAQ / P-code definition: https://knowledge.base.unocha.org/wiki/spaces/imtoolbox/pages/2493153411
- Nigeria Subnational Administrative Boundaries (COD-AB): https://data.humdata.org/dataset/cod-ab-nga
- Canonical source snapshot: https://github.com/open-admin-data/nigeria-administrative-divisions

## Remaining gate

The authoritative COD-AB resource must be downloaded and inspected, then its P-codes and lineage compared to the GRID3 source records and canonical source snapshot. Until that comparison yields a complete, evidenced crosswalk reviewed by a human, the crosswalk JSON remains an operator-supplied input and no mapping rows may be approved.
