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

## Committed reference snapshot integrity (2026-11-25)

The repository contains the two acquired GeoJSON files under `data/reference/nigeria/ocha-cod-ab/`. Their exact committed UTF-8 bytes are pinned in `manifest.json`:

- States: 37 features; SHA-256 `e6fe01536b567cf94ae381860b4a6cc6f955f498f27f4293ecec1fc3b19c6a70`.
- LGAs: 774 features; SHA-256 `f7f7150dca85ac2011d8cf290f16fa3250caf04a99af8dfc9ce20a22dea7aa3c`.

The committed source schema uses `adm1_name` and `adm2_name`, not `adm1_en` / `adm2_en`. The downloader now accepts both documented field-name variants while preserving the original source properties. Parent State name validation uses the same alias resolution as the State inventory.

**Integrity limitation:** the historical acquisition manifest was not committed alongside these GeoJSON files. The new manifest therefore records a hash of the exact repository snapshot and explicitly marks the historical two-capture comparison and metadata/ObjectID rechecks as unverifiable from the committed artifacts. It does not claim to recreate the historical acquisition proof or certify boundary geometry.

Run:

```bash
npm run test:nigeria-ocha-cod-ab-download
npm run test:nigeria-ocha-cod-ab-reference
```

The reference-integrity test checks the exact file hashes, byte lengths, 37/774 feature counts, source schema, unique P-codes, and every LGA's parent State and country P-code. These checks establish repository artifact integrity and administrative hierarchy consistency only; they do not establish legal boundary authority or geometry equivalence.

