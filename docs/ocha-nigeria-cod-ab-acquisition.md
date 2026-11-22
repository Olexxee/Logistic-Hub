# OCHA Nigeria COD-AB reference acquisition

## Source

This acquisition captures the OCHA Nigeria Subnational Administrative Boundaries (COD-AB) service:

- Feature service: https://gis.unocha.org/server/rest/services/Hosted/NGA_Administrative_Bounderies/FeatureServer
- State layer: 5, nga_admbnda_adm1_osgof_20190417
- LGA layer: 6, nga_admbnda_adm2_osgof_20190417
- Expected inventory: 37 States and 774 LGAs / FCT Area Councils
- Source layer version/validity date: 17 April 2019
- Catalogue review date: 30 October 2025

The catalogue's 2026 update timestamp must not be interpreted as a new boundary edition. The dataset describes the 2019 validity date and 1996 boundary lineage. Re-check the publisher's current licensing and attribution terms before redistributing the downloaded files.

## Acquisition integrity

Run:

```bash
npm run db:download:nigeria-ocha-cod-ab
npm run test:nigeria-ocha-cod-ab-download
```

The downloader:
1. Captures metadata and complete ObjectID inventories for both layers.
2. Downloads all features in explicit ObjectID batches, requesting GeoJSON in EPSG:4326.
3. Rechecks both layers' metadata and ObjectID inventories.
4. Downloads both complete layers a second time and compares canonicalized full-content SHA-256 digests.
5. Rechecks metadata and ObjectID inventories again.
6. Requires 37/774 records, unique non-empty P-codes, polygon geometry, unique normalized State names, one consistent ADM0 country P-code, and every LGA's parent P-code, parent State name, and ADM0 P-code to agree with the captured State inventory in both complete captures.
7. Writes both GeoJSON files and a manifest only after both complete captures agree.

The service does not expose an edit-tracking timestamp. Two matching full captures are stronger than relying on metadata and ObjectID inventory alone, but are not a transactional snapshot guarantee: a change that occurs and reverts between observations cannot be ruled out.

## Identity and safety

OCHA P-codes remain OCHA source identifiers. The downloader does not assume equivalence with GRID3 statecode / lgacode, nor with Logistic Hub canonical State/LGA IDs. Names are retained as review labels, not used to create identity mappings.

The files are local reference artifacts only. This command does not import data, create or approve crosswalk mappings, attest a boundary dataset, change canonical geography, modify ServiceZones, or change booking behavior.
