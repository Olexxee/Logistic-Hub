# Nigeria administrative crosswalk — connected Neon read-only audit (production link unverified)

**Audit date:** 2026-11-30  
**Dataset:** `cmwlpkm660000wbik0jxtj3do`  
**Connected Neon branch (production link unverified):** Neon `logistic-hub` / `production`  
**Canonical snapshot:** `NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06`

## Deployment and database identity boundary

The user confirmed that the Render service below is the correct Logistic-Hub service. The Render connector does not expose runtime environment-variable values, so the service's `DATABASE_URL` could not be inspected. The Neon project below is the connected project used for this read-only database inspection; the available evidence does not prove it is the database referenced by that Render service.

- Render service: `Logistic-Hub`, service ID `srv-dc6gfo5g1s2s73cfoii0`.
- Render repository and branch: `Olexxee/Logistic-Hub` / `main`.
- Current Render service URL: `https://logistic-hub-kszg.onrender.com`.
- Latest live Render deploy at audit time: `d94e93f18ef82aeb966616c3fc6c21019ef40b31` (PR #378).
- The previously supplied `https://logistic-hub-w4ma.onrender.com` does not match the current service URL.
- Neon project: `logistic-hub`, ID `icy-shape-05124971`.
- Neon branch: `production`, primary and default.
- Database: `neondb`, PostgreSQL 18.

Render metadata confirms the service's repository, branch, URL, and deployed commit. It does not establish which Neon database the service uses. Treat every database value below as an observation from the connected Neon project, not as confirmed production state. No production database mutation was attempted.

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

The source State code in GRID3 is `OS`; its canonical target code is `NG-OS`. The connected Neon inventory contains one Osun State and 30 child LGA source features.

All 31 current Osun mappings remain PENDING, with no reviewer identities or timestamps. None is approval-eligible merely because a candidate exists.

Current imported evidence records six reciprocal different-name spatial leads and seven low-IoU exact-name cases for Osun. These are investigation priorities, not confirmed mapping errors or approvals. Their stored IoU values are candidate diagnostics; the adjudication worklist requires pinned source artifacts and human assessment before any decision.

## Operational state before any scope change

The inspected Neon schema has no `administrative_boundary_operational_scopes` table. Migration `20261130130000_provisional_admin_operational_scopes` is not recorded as applied in that branch's `_prisma_migrations`. The Render-to-Neon binding remains unverified.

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

A read-only comparison was performed for all 811 candidate rows against canonical data in the connected Neon project:

- Candidate target IDs checked: 811.
- Canonical target codes and names matched: 811.
- LGA parent-State IDs matched: 774.
- Mismatches: 0.

The candidate draft metadata was reconciled to the current canonical digest while retaining its prior digest for traceability. This did not approve or persist any mapping.

## Migration and mutation status

- No SQL write was executed against the inspected Neon database; no production write was attempted.
- No mapping was approved, rejected, or rewritten.
- No reviewer identity or timestamp was changed.
- No operational scope was created or enabled.
- No service zone, availability, or tariff was created, activated, or modified.
- No migration was applied to the inspected Neon database; production migration status is unverified.
- No national dataset attestation was performed.

The existing operational-scope migration passed CI validation and disposable-PostgreSQL migration checks, but is not recorded as applied in the inspected Neon branch. Do not infer production migration state from this observation. Before any separately authorized migration, verify the Render service's actual database binding and inspect that database's migration history.


## Fresh spatial overlay recomputation

The previous six and seven investigation counts were recomputed from the current GRID3/OCHA overlay audit generated by CI, rather than accepted from the earlier candidate-draft report.

- Workflow artifact: [Nigeria LGA spatial overlay audit](https://github.com/Olexxee/Logistic-Hub/actions/runs/46501545036).
- Artifact SHA-256: `e1e779fb8b4f4fccc2abb10ae5dffe6451098db3ceee3d77e6d107a7b62a8ef2`.
- GRID3 LGA source SHA-256: `e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9`, matching the observed dataset source-version component in connected Neon.
- OCHA LGA source SHA-256: `f7f7150dca85ac2011d8cf290f16fa3250caf04a99af8dfc9ce20a22dea7aa3c`.
- Full nationwide overlay inventory: 774 GRID3 LGAs, 774 OCHA LGAs, 703 exact normalized parent/name pairs, 3,746 positive-area candidate pairs, and 73 reciprocal different-name pairs.
- Osun: 24 exact normalized name/parent pairs and six reciprocal different-name spatial leads.
- Seven Osun exact-name pairs have IoU below 0.50. These remain review priorities, not confirmed mapping errors.

### Six current reciprocal different-name leads

| GRID3 source | OCHA spatial candidate | IoU |
|---|---|---:|
| Ayedire | Aiyedire | 0.732969 |
| Ola Oluwa | Ola-oluwa | 0.760368 |
| Odo Otin | Odo-Otin | 0.729578 |
| Atakunmosa East | Atakumosa East | 0.652355 |
| Atakunmosa West | Atakumosa West | 0.696392 |
| Ayedade | Aiyedade | 0.669691 |

### Seven exact-name, low-IoU priorities

| Osun LGA | IoU |
|---|---:|
| Irepodun | 0.213967 |
| Boripe | 0.366933 |
| Ede North | 0.371362 |
| Olorunda | 0.423239 |
| Ilesha West | 0.424484 |
| Ife North | 0.442491 |
| Ilesha East | 0.479441 |

### Geometry hash cross-check

The current CI human-review package includes the pinned GRID3 State/LGA GeoJSON. SHA-256 was recomputed over the recursively key-sorted geometry object for Osun's one State and 30 LGA features. All 31 hashes exactly matched the geometry hashes stored on the corresponding source-feature rows in connected Neon.

This confirms the imported Osun geometries correspond to the current pinned source geometries. It does not certify that either dataset is a legal boundary source or that a GRID3/OCHA candidate pair is the same administrative identity.

The current OCHA package explicitly records that its historical acquisition manifest is absent. Spatial IoU, name normalization, and reciprocal overlap remain diagnostic evidence only. Human decisions still require independent authoritative identity evidence, rationale, and reviewer attribution.

The adjudication materializer now accepts this current overlay audit format, pins its exact artifact hash and source provenance, keeps State polygon status `NOT_ASSESSED` where the current audit provides no State IoU, and emits source geometry hashes in the worklist. The nationwide register must be built from the downloaded CI artifact before the Osun subset command is run.
