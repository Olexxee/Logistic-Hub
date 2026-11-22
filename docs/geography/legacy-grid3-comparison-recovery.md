# Recovering the legacy GRID3 comparison

The original read-only comparison was generated on 2026-11-18. Its recorded source hashes are:

- States: `78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4`
- LGAs: `e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9`

The report recorded 37/37 state matches and 741/774 LGA matches. It did not retain a feature-level mapping ledger. The recovery command reruns the historical normalized-name comparison against the current canonical database and emits candidate rows with explicit `LEGACY_NAME_MATCH_UNVERIFIED` status.

## Run

1. Ensure the exact historical GRID3 source files are present under `data/reference/nigeria`.
2. Ensure the local environment points to the intended read-only database.
3. Run:

```sh
npm run db:recover:nigeria-legacy-boundary-comparison -- --output=data/reference/nigeria/grid3-legacy-comparison-recovery.json
```

The command writes a JSON report to stdout and, when `--output=path/to/report.json` is supplied, writes the same UTF-8 JSON to that file. It also records a deterministic SHA-256 digest of the canonical Country/State/LGA snapshot read during that run. The output file is consumed by the later crosswalk candidate-draft builder.

## Safety and interpretation

- The command performs database reads only. It does not write mappings, update canonical geography, or modify operational ServiceZones.
- It refuses to treat a different GRID3 state or LGA hash as the historical source snapshot.
- It reproduces normalized-name comparison logic; it does not establish source-code equivalence, legal identity, or polygon topology.
- Every reconstructed row is an unverified review lead. A match must not be copied into the explicit crosswalk or used to approve a boundary dataset without independent feature-level evidence and human review.
- Ambiguous source names, ambiguous canonical names, unresolved parent states, and likely parent-State mismatches remain unresolved.
- A canonical snapshot digest is specific to the database state read by that run. If the database has changed since 2026-11-18, the reconstructed rows may not reproduce the original 741 count. Do not force the count by weakening matching rules.

This recovery artifact is not a replacement for the explicit, evidence-backed crosswalk workflow.
