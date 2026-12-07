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

## Safety boundaries

- No automatic identity approval or dataset attestation.
- No nationwide operational use from a scoped pending dataset.
- No service-zone, availability, tariff, route, booking or production-data mutation from boundary resolution.
- No weakening of canonical snapshot freshness checks.
- No conversion of provisional mappings to approved mappings.
- Legal-boundary status remains `NOT_CERTIFIED`.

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
node --test test/service-zones-admin.service.test.js test/service-zones-readiness.test.js
npm run db:validate
npm run api:validate
npm test
```

A successful CI run does not apply the production scope migration, enable the Osun scope, activate service zones, or change production data. Those remain separate, explicitly authorized operational actions.
