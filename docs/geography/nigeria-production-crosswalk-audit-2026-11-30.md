# Nigeria administrative crosswalk — production read-only audit

**Audit date:** 2026-11-30  
**Dataset:** `cmwlpkm660000wbik0jxtj3do`  
**Production branch:** Neon `logistic-hub` / `production`  
**Canonical snapshot:** `NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06`

## Production identity evidence

The user confirmed that the Logistic-Hub Render deployment and connected Neon project are the production pair.

- Render service: `Logistic-Hub`, service ID `srv-dc6gfo5g1s2s73cfoii0`.
- Render repository and branch: `Olexxee/Logistic-Hub` / `main`.
- Current Render service URL: `https://logistic-hub-kszg.onrender.com`.
- Latest live Render deploy at audit time: `d94e93f18ef82aeb966616c3fc6c21019ef40b31` (PR #378).
- The previously supplied `https://logistic-hub-w4ma.onrender.com` does not match the current service URL.
- Neon project: `logistic-hub`, ID `icy-shape-05124971`.
- Neon branch: `production`, primary and default.
- Database: `neondb`, PostgreSQL 18.

Render service metadata confirms the deployed repository and live commit. The Render connector does not expose runtime secret values, so the exact environment-variable binding was not read or logged. The user confirmation, matching deployed repository, Neon production branch, application schema, and exact imported dataset provide the operational identification used for this read-only audit.

## Dataset and import

| Field | Independently observed value |
|---|---|
| Dataset ID | `cmwlpkm660000wbik0jxtj3do` |
| Source key | `GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES` |
| Source version | `78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9` |
| Canonical snapshot key | `NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06` |
| Canonical snapshot digest | `4251369b02a46a9b4919f530748a78486dc44f678ebf02f45e1d697b0d494dd1` |
| Dataset verification status | `PENDING` |
| Verification revision | `812` |
| Verified timestamp / reviewer | none |
| Dataset created | `2026-11-18T05:56:26.808Z` |
| Dataset updated | `2026-11-30T19:14:43.112Z` |

The canonical digest was independently recomputed from all 37 Nigerian State records and 774 LGA records using the same recursively key-sorted canonical snapshot shape as the application. It matches the pinned digest above.

The import audit event is `NIGERIA_BOUNDARY_PROVISIONAL_CROSSWALK_IMPORTED`, created at `2026-11-30T19:14:43.931Z`. Its metadata records 811 total mappings, 811 pending, zero approved, and `operationalScopeEnabled: false`.

## Mapping inventory and integrity

| Check | State | LGA | Total |
|---|---:|---:|---:|
| Source features | 37 | 774 | 811 |
| Mapping rows | 37 | 774 | 811 |
| Pending | 37 | 774 | 811 |
| Approved | 0 | 0 | 0 |
| Rejected | 0 | 0 | 0 |
| Reviewer identity present | 0 | 0 | 0 |
| Review timestamp present | 0 | 0 | 0 |
| Canonical snapshot key correct | 37 | 774 | 811 |
| Flat imported snapshot digest matches | 37 | 774 | 811 |
| Geometry hash missing | 0 | 0 | 0 |
| Structurally validated features | 37 | 774 | 811 |

Additional read-only checks:

- Duplicate source feature identities: 0.
- Duplicate canonical State/LGA targets: 0.
- Source features without a mapping: 0.
- LGA rows without a resolvable source parent State: 0.
- Source parent-code mismatches: 0.
- Canonical mapping parent mismatches: 0.
- Canonical LGA parent-State mismatches: 0.

The imported mapping evidence stores the snapshot digest in the legacy flat property `canonicalSnapshotDigest`. It does not yet contain the nested `canonicalSnapshot: { key, digest }` structure written by the corrected human-review service. Existing rows were not rewritten. The review service will write the nested structure when a human decision is made and will retain the prior candidate evidence under `sourceCandidateEvidence`.

## Osun evidence

The source State code in GRID3 is `OS`; its canonical target code is `NG-OS`. The production inventory contains one Osun State and 30 child LGA source features.

All 31 current Osun mappings remain PENDING, with no reviewer identities or timestamps. None is approval-eligible merely because a candidate exists.

Current imported evidence records six reciprocal different-name spatial leads and seven low-IoU exact-name cases for Osun. These are investigation priorities, not confirmed mapping errors or approvals. Their stored IoU values are candidate diagnostics; the adjudication worklist requires pinned source artifacts and human assessment before any decision.

## Operational state before any scope change

The production schema currently has no `administrative_boundary_operational_scopes` table. Migration `20261130130000_provisional_admin_operational_scopes` is not recorded as applied in `_prisma_migrations`.

Existing operational records observed:

| Table | Total | Enabled / active |
|---|---:|---:|
| `service_zones` | 2 | 0 active |
| `service_availability` | 2 | 2 enabled |
| `platform_route_availability` | 1 | 1 enabled |
| `platform_route_rates` | 2 | 2 ACTIVE |
| `pricing_rules` | 0 | 0 active |
| `platform_operational_tariffs` | 0 | 0 published |
| `platform_operational_tariff_availability` | 0 | 0 enabled |

The two existing Osun service zones are Delyx / Ife Central and Emerson / Osogbo; both are inactive. Their records predate the crosswalk import. The two service-availability records and the route availability/rate records also predate the import. The only audit event observed in the import time window was the crosswalk import event. No service-zone, availability, or tariff record was changed by the audit.

**Important pre-existing condition:** availability and route flags are enabled even though both associated service zones are inactive. This audit did not change them. They require separate operational review before any service-zone activation.

## Candidate snapshot reconciliation

The committed candidate draft previously carried canonical snapshot digest `25106e522e8cc6fe66f72724e88253f927692fecf02b46c060bc2a1bbc1006cc`, which is stale relative to the current canonical snapshot.

A read-only comparison was performed for all 811 candidate rows against production canonical data:

- Candidate target IDs checked: 811.
- Canonical target codes and names matched: 811.
- LGA parent-State IDs matched: 774.
- Mismatches: 0.

The candidate draft metadata was reconciled to the current canonical digest while retaining its prior digest for traceability. This did not approve or persist any mapping.

## Migration and mutation status

- No production SQL write was executed.
- No mapping was approved, rejected, or rewritten.
- No reviewer identity or timestamp was changed.
- No operational scope was created or enabled.
- No service zone, availability, or tariff was created, activated, or modified.
- No production migration was applied.
- No national dataset attestation was performed.

The existing operational-scope migration passed CI validation and disposable-PostgreSQL migration checks, but remains unapplied in production. Do not blindly reapply it; first confirm the deployed application version and the production migration history immediately before a separately authorized migration operation.
