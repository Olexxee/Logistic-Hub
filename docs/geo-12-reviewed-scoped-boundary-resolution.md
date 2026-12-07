# GEO-12 — Reviewed scoped boundary resolution and service-zone activation

## Purpose

Keep the Osun-only operational rollout safe when the underlying GRID3 dataset remains nationally pending, while allowing either explicitly provisional mappings or fully reviewed mappings to resolve coordinates and support parcel service-zone activation.

This phase closes the contract gap between the reviewed operational-scope writer and the shared coordinate resolver.

## Operational modes

### PROVISIONAL_SCOPED

- The source dataset remains `PENDING` and unattested.
- The State and all 30 LGA mappings remain `PENDING`.
- Every mapping uses `PROVISIONAL_CROSSWALK_V1` and carries the pinned crosswalk digest and explicit provisional-use marker.
- The operational scope is limited to Osun (`NG-OS`).
- Provisional operation does not approve identity mappings or certify legal boundaries.

### REVIEWED_SCOPED

- The source dataset remains nationally `PENDING` and unattested.
- The Osun State mapping and all 30 LGA mappings must be `APPROVED`.
- The resolver rechecks the persisted review decision, source identity, canonical target, snapshot key/digest, reviewer identity, review timestamp, independent evidence publishers, and spatial assessment.
- The operational scope remains limited to Osun and the pinned crosswalk release.
- A reviewed operational scope does not attest the nationwide dataset or certify legal boundaries.

The resolver rejects mixed mapping states. A scope cannot combine pending provisional mappings with approved reviewed mappings.

## Activation contract

Parcel service-zone activation and readiness consume the same shared administrative resolver used by coordinate-based booking resolution.

Activation continues to require:
- a valid service-zone polygon;
- an effective parcel availability window;
- an active State and country;
- containment within the mapped canonical LGA or State boundary;
- no prohibited overlap with active service zones.

Parcel corridor tariffs remain a separate route-pricing prerequisite and are not required merely to activate a geographic service zone. Driver/dispatch coverage is also reported separately from geographic activation readiness.

Activation audit metadata records the canonical geography mode. Reviewed scoped activation is recorded as `REVIEWED_SCOPED`; provisional activation remains `PROVISIONAL_SCOPED`.

## Pinned-source topology evidence (7 December 2026)

The pinned GRID3 files were independently hash-checked against both `data/reference/nigeria/manifest.json` and `provisional/manifest-v1.json` before running the exact fixed-precision overlay.

Pinned source version:
`78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4-e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9`

Results across all 37 States and 774 LGAs:
- 0 States with positive-area LGA interior overlap.
- 0 States with LGA union outside its parent State.
- 4 States have State-minus-LGA residual geometry; these are not automatically classified as land gaps.
- Osun has 30 LGAs, zero interior overlap, zero outside-parent area and zero State-minus-LGA residual at the declared 0.01 m projected precision.

A live-source diagnostic run on 7 December reported 774/774 LGA parent relationships valid, zero overlap pairs and zero unverified States. Seven uncovered sample points were reported in Lagos only; sampling is diagnostic, not proof of exact coverage. Live-source acquisition can receive HTTP 304 responses from ArcGIS, so those volatile checks are now manual-dispatch diagnostics rather than pull-request gates. The pinned-source overlay and its synthetic tests remain pull-request gates.

The residual WorldCover screen is not legal or cadastral evidence. Across all residuals, 97.3793% of sampled pixels were water, wetland or mangrove, but 1,596 non-water review-candidate features (64,646 pixel centres) remain flagged for manual interpretation. No coverage certification is claimed.

Evidence: [Nigeria boundary hierarchy workflow](https://github.com/Olexxee/Logistic-Hub/actions/runs/47831059827). The workflow uploads the pinned-source overlay report and residual geometries as an artifact. The pinned job verifies the committed source hashes before analysis and performs no database or service-zone writes.

## Safety boundaries

- No automatic identity approval or dataset attestation.
- No nationwide operational use from a scoped pending dataset.
- No service-zone, availability, tariff, route, booking or production-data mutation from boundary resolution.
- No weakening of canonical snapshot freshness checks.
- No conversion of provisional mappings to approved mappings.
- Legal-boundary status remains `NOT_CERTIFIED`.

## Full 811-row crosswalk verification

The Prisma CI workflow now creates a separate ephemeral PostgreSQL database, applies migrations, seeds the canonical Nigeria inventory, imports the exact pinned GRID3 reference features, and runs the pending-crosswalk importer in dry-run mode.

That dry run must validate all 37 State and 774 LGA rows against source feature IDs/codes/names, geometry hashes, canonical targets, parent-State hierarchy, pinned source/crosswalk hashes and canonical snapshot digest. It must report 811 pending candidate mappings, zero approvals, no operational scope, and no crosswalk database mutation.

This is a disposable CI database. It does not import mappings into production and does not authorize national or Osun operational scope.

## Verification

Focused automated coverage must prove:
- pending provisional mappings still resolve only within the enabled Osun scope;
- reviewed approved mappings resolve only when all review evidence remains valid;
- mixed mapping states fail closed;
- tampered source identity or review evidence fails closed;
- service-zone activation records the resolved geography mode and does not bypass containment, availability or overlap checks.

Run on Node 22:
```powershell
node --test test/nigeria-provisional-operational-scope.test.js
node --test test/service-zones-admin.service.test.js test/service-zones-readiness.test.js test/service-zones-reviewed-scoped-activation.test.js
npm run db:validate
npm run api:validate
npm test
```

A successful CI run does not apply the production scope migration, enable the Osun scope, activate service zones, or change production data. Those remain separate, explicitly authorized operational actions.
