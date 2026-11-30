# Osun provisional administrative boundary scope — 30 November 2026

## Decision and boundary

This phase enables the pinned GRID3-to-canonical provisional crosswalk for **Osun State only**. It does not promote the national dataset from `PENDING` to `VERIFIED`, approve the 811-row national crosswalk, or change canonical State/LGA records.

The accepted scope is the one Osun State and its 30 LGAs in:

- `data/reference/nigeria/provisional/grid3-to-canonical-provisional-crosswalk-v1.csv`
- `data/reference/nigeria/provisional/manifest-v1.json`

The policy identifier is `OSUN_PROVISIONAL_SCOPE_V1`. Its fixed source version and crosswalk SHA-256 are embedded in the runtime policy and checked against the committed manifest and exact CSV bytes.

## Runtime controls

The provisional path is considered only when no verified national boundary snapshot exists. If a verified snapshot exists but fails validation or is stale, the system does **not** fall back to the provisional path.

Before preparing the Osun resolver, runtime checks:

1. Dataset source key, exact source version, and `PENDING` verification status.
2. Database manifest source hashes, CC BY 4.0 licence, attribution, and retrieval timestamp.
3. Committed crosswalk SHA-256 and manifest controls; the artifact must still declare every mapping pending, not approval-eligible, and non-operational at national scope.
4. Exactly one Osun State feature and 30 Osun LGA features from the pinned dataset.
5. Exact source feature IDs, source codes, and parent-State codes from the crosswalk.
6. `STRUCTURE_VALIDATED` status and stored geometry SHA-256 for every source feature.
7. Exactly one canonical Nigeria State with code `NG-OS`, exactly 30 canonical LGAs, unique canonical codes, and all 30 LGA targets under that State.
8. A one-to-one 30-row source-to-canonical LGA mapping.

Any failed check returns an unavailable result. There is no fuzzy-name fallback or nearest-polygon identity substitution.

## What the scope enables

- Parcel service-zone activation containment checks against the pinned Osun State/LGA geometry.
- Parcel coordinate-to-administrative-identity checks for pickup and destination points inside Osun.
- Existing service-zone and booking checks remain in force: active geography, valid service-zone polygon, service availability, overlap policy, coordinate-to-zone consistency, and LGA containment.

The scope does **not** activate zones or availability, create pricing, configure route tariffs, add drivers or hubs, or grant operational permission to another State. Parcel routes with either endpoint outside Osun remain blocked until that endpoint's State is covered by the verified national resolver or a separately accepted scope. Non-parcel services retain their existing rules.

## Known uncertainty accepted for this limited rollout

The Osun crosswalk contains 30 LGA candidates:

- 6 reciprocal different-name spatial leads.
- 7 additional P1 low-IoU exact-name cases.
- 4 curated research-name leads.
- The remaining rows are name-and-parent-State candidates with spatial review metadata.

These issues are retained in the prepared resolver's risk metadata. The current policy uses the candidate canonical targets already recorded in the pinned crosswalk; it does not claim that overlap evidence or names independently establish legal identity. This is a deliberately bounded operational risk decision, not a legal boundary certification.

## Reconciliation and rollback

When OSGOF provides authoritative source identifiers or geometry:

1. Create a new crosswalk version; never overwrite v1.
2. Reconcile all 30 Osun source features and canonical targets, preserving old/new values and evidence.
3. Re-run source, geometry-hash, hierarchy, canonical-target, and service-zone containment checks.
4. Replace or withdraw the scope policy through a reviewed code change.
5. Only then consider any other State as a separately scoped operational release.

Removing the Osun policy or invalidating its pinned source/crosswalk integrity makes the provisional resolver unavailable. The national verification state remains unchanged throughout.
