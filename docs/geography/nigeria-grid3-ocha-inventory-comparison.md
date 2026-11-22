# GRID3 and OCHA administrative inventory comparison

## Purpose

Compare the GRID3 Nigeria operational boundary inventory with the OCHA Nigeria COD-AB inventory after both source captures have been acquired locally.

Run:

```bash
npm run db:compare:nigeria-grid3-ocha-inventories
npm run test:nigeria-grid3-ocha-inventory-comparison
```

Default inputs:

- GRID3: `data/reference/nigeria/`
- OCHA: `data/reference/nigeria/ocha-cod-ab/`

Default output:

- `data/reference/nigeria/grid3-ocha-inventory-comparison.json`

Override paths with `--grid3-dir=...`, `--ocha-dir=...`, and `--output=...`.

## Matching rules

- State candidates are paired by normalized State name. The FCT label variants `FCT`, `Abuja`, and `Federal Capital Territory` are normalized to the same comparison label.
- LGA candidates are paired only by normalized LGA name plus normalized parent-State name.
- Source feature IDs, source codes, and P-codes are retained separately.
- Duplicate source IDs/codes and missing required labels fail the comparison.
- Missing parent references, ambiguous name groups, and parent-label mismatches are reported for review.
- No fuzzy matching, alias substitutions, or statutory corrections are applied.

## Hard limitations

This is an inventory/name-hierarchy comparison, not a polygon comparison.

- It does not inspect coordinates, compute polygon intersections, calculate overlap, or measure boundary displacement.
- A matched pair is a research lead only. It does not establish geographic identity or spatial equivalence.
- OCHA P-codes, GRID3 identifiers/codes, and Logistic Hub canonical IDs remain separate namespaces.
- The output creates no crosswalk mappings and approves none.
- No database, canonical geography, dataset attestation, booking behavior, or ServiceZone is changed.

A subsequent geometry review must inspect the actual OCHA and GRID3 polygon artifacts and independently assess overlap, topology, and source vintage before any candidate can be considered for human approval.
