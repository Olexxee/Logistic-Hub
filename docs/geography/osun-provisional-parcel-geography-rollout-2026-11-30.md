# Osun provisional parcel geography rollout

**Decision date:** 30 November 2026  
**Scope:** Osun State — Ife Central (Ile-Ife) and Osogbo only  
**Trust level:** Provisional operational geography; not a nationwide boundary attestation

## Decision

The platform may use the pinned GRID3 boundary geometry and the v1 provisional canonical crosswalk for the two explicitly scoped Osun LGAs while the official OSGOF evidence request is pending.

This is not a waiver of geometry validation, point-in-polygon uniqueness, parent-State consistency, full service-zone containment, active service availability, overlap checks, pricing, or booking-time revalidation. It is a narrowly scoped operational exception to the requirement that every national identity mapping be human-approved before any parcel geography can be used.

## Exact launch scope

| Level | Source feature ID | GRID3 source code | Canonical code | Name |
|---|---:|---|---|---|
| State | 1156 | OS | NG-OS | Osun |
| LGA | 28583 | 30011 | NG030011 | Ife Central |
| LGA | 28654 | 30030 | NG030030 | Osogbo |

Both LGA candidates are `P2_MODERATE_IOU_EXACT_NAME`, have exact normalized-name counterparts, and have no reciprocal different-name conflict. They are not legal boundary certifications. Their IoU values are retained in the provisional crosswalk and mapping evidence.

No other Osun LGA is operationally resolvable through the provisional path. No other Nigerian State is operationally resolvable through the provisional path. The remaining 36 State/FCT administrative units and 28 other Osun LGAs are deliberately outside this launch scope.

## Runtime controls

The provisional resolver is separate from the verified nationwide resolver. It accepts only when all of these hold:

1. Dataset source key and pinned GRID3 source version match.
2. Dataset remains `PENDING` and has no verification attestation.
3. Dataset manifest contains the exact v1 crosswalk SHA-256 and the exact `OSUN_IFE_CENTRAL_OSOGBO_V1` scope.
4. The canonical State/LGA snapshot digest still matches the digest recorded during mapping import.
5. The Osun State and two LGA source features have the expected source IDs, codes, names and parent relationship.
6. Every scoped source geometry is structurally validated and its stored geometry SHA-256 still matches.
7. All three mappings remain pending and carry the expected provisional mapping evidence.
8. Both LGA mappings retain `P2_MODERATE_IOU_EXACT_NAME` and `reciprocalDifferentNameLead=false`.

If any check fails, provisional resolution fails closed. A verified dataset, when present, takes precedence; a stale verified dataset does not silently fall back to provisional data.

## Import the complete provisional crosswalk

The crosswalk and geometry import must already exist in the target database. First run a dry-run to validate all 811 source-to-canonical assignments, including the unresolved conflict leads. The 808 non-launch mappings remain pending and non-operational:

```bash
npm run db:apply:nigeria-provisional-osun-launch-mapping
```

Review the dataset version, canonical snapshot digest, all 811 target IDs and the exact three-LGA operational scope. Then apply with an active ADMIN or PLATFORM_OWNER actor:

```bash
npm run db:apply:nigeria-provisional-osun-launch-mapping -- --apply --confirm-production --actor-user-id=<ACTIVE_PLATFORM_ADMIN_USER_ID>
```

The script:
- verifies the crosswalk against its pinned SHA-256;
- verifies the exact GRID3 source version and every imported feature's stored geometry hash, plus pinned hashes for the three launch features;
- resolves canonical targets by stable codes, not names;
- refuses to overwrite an already approved or rejected mapping;
- writes all 37 State and 774 LGA mappings with `reviewStatus=PENDING`, no reviewer and no review timestamp; only Osun, Ife Central and Osogbo carry the provisional operational flag;
- stores the exact provisional scope and canonical snapshot digest in the dataset manifest;
- writes one batch-level operational audit event;
- does not set the dataset to `VERIFIED`, attest it, or modify service-zone records.

Do not run the apply command against production until the dry-run output has been reviewed. A production apply requires the explicit confirmation flag and an active ADMIN or PLATFORM_OWNER actor ID.

## Service-zone activation

For parcel zones assigned to Ife Central or Osogbo, the existing service-zone activation path still requires:
- valid operational polygon;
- full polygon containment inside the mapped canonical LGA geometry;
- effective parcel availability;
- no prohibited overlap with an active zone;
- active State and country.

Parcel booking repeats coordinate-to-LGA resolution and whole-zone containment using the same scoped provisional resolver. Coordinates outside Ife Central and Osogbo remain unresolved, even if an unrelated service zone is active.

The readiness response exposes `canonicalGeographyTrust: "PROVISIONAL"` and the provisional scope. Do not describe these zones as using a verified or legally authoritative boundary dataset.

## OSGOF reconciliation

The OSGOF request was sent on 30 November 2026. When a response arrives:
- preserve v1 and build a new crosswalk revision;
- compare official State/LGA identifiers, hierarchy, legal/provenance basis and geometry lineage;
- record old target, proposed target, evidence, rationale, reviewer and effective date;
- update provisional mapping decisions through the existing controlled review workflow;
- rerun topology, containment, canonical snapshot freshness and booking tests;
- expand operational scope only through a separately reviewed code/configuration change.

If the official evidence contradicts a launch mapping, disable the affected provisional scope before correcting it. Do not silently rewrite an in-flight booking's stored administrative identity.

## Explicit non-goals

This rollout does not:
- approve the other 808 provisional candidate mappings;
- resolve the 73 nationwide reciprocal different-name leads or 35 low-IoU exact-name cases;
- make OSGOF or GRID3 a legally certified boundary source;
- activate service zones automatically;
- enable payments or external transfers;
- enable service in any other State or Osun LGA.
