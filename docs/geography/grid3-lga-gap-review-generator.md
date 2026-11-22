# GRID3 LGA gap review generator

This command prepares a read-only review report for the historical GRID3 LGA comparison gaps.

## Run when the local repository and database environment are available

```bash
npm run db:review:nigeria-grid3-lga-gaps
```

The command expects these acquired source files:

- `data/reference/nigeria/grid3-nigeria-states.geojson`
- `data/reference/nigeria/grid3-nigeria-lgas.geojson`
- `data/reference/nigeria/manifest.json`

It writes `data/reference/nigeria/grid3-lga-gap-review.json`. Override the destination with `--output=path/to/report.json`.

## What it does

- Reads GRID3 LGA feature IDs, source codes and parent State labels from the downloaded source.
- Compares source records with the checked-in canonical Nigeria geography seed.
- Emits candidate rows for exact normalized-name matches and a deliberately small list of researched spelling/name leads.
- Includes the canonical seed source IDs and codes so reviewers can later construct explicit mapping records.
- Leaves unresolved records visible rather than guessing a canonical target.

## What it does not do

- It does not connect to or mutate the database.
- It does not create or rename canonical geography records.
- It does not generate approved crosswalk mappings.
- It does not approve aliases based on name similarity.
- It does not modify ServiceZones or enable coordinate resolution.

Every proposed row is marked `PENDING_HUMAN_REVIEW`. A reviewer must verify the exact GRID3 feature, source code, canonical target, parent State, and authoritative evidence before adding it to the explicit crosswalk. The report is a review aid, not an input to booking or dataset attestation.

The current curated alias list includes the previously researched candidates. It intentionally leaves the unresolved canonical counterparts (including Atakunmosa East/West, Atisbo, Birnin Magaji-Kiyaw, Tarmuwa, Wamakko, Obi Nwga, Munya, and the Obio/Akpor vs Obia/Akpor label discrepancy) visible for manual investigation.
