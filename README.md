# Logistic Hub — Backend

Logistic Hub is a Nigeria-focused logistics platform for local parcel delivery, inter-state shipments and passenger rides. The backend is the authoritative owner of identity, authorization, serviceability, pricing, booking state, dispatch, custody and financial records.

## Repository ownership

| Repository | Responsibility |
|---|---|
| [Logistic-Hub](https://github.com/Olexxee/Logistic-Hub) | Backend API, domain rules, persistence, authorization and operational services |
| [logistic-frontend](https://github.com/Olexxee/logistic-frontend) | Admin, Driver Hub, Support, Partner and Hub operational workspaces |
| [logistichub](https://github.com/Olexxee/logistichub) | Customer experience and future customer-facing SEO |

The two frontend repositories are deliberately separate. Do not move operational Admin/Driver/Support duties into the customer frontend.

## Technology and architecture

- Node.js (ES modules), Express 5, PostgreSQL and Prisma 6.
- API prefix: `/api/v1`.
- Layering: database/repository → service → controller → validator → route.
- Services own business rules; database operations own transaction boundaries.
- Controllers remain thin and use the shared async/error/response infrastructure.
- Backend authorization and resource ownership are authoritative. Frontend route guards are not security controls.
- Money is represented in integer minor units. Never use floating-point arithmetic for monetary values.
- Mutations that require replay protection use `Idempotency-Key`; accepted quotes and operational decisions must preserve their immutable snapshots.
- The API, transactional-email outbox worker and unpaid-assignment expiry worker run in one Render Web Service process. A separate worker service is not required for the current deployment model.

## Product and domain boundaries

- A parcel booking is not a delivery leg. One booking may contain multiple legs with different workers, partners, vehicles and custody parties.
- Parcel and passenger-ride workflows are distinct. Ride pricing and lifecycle must not be inferred from parcel quote rules.
- Local parcel delivery may be direct; hubs are not mandatory merely because a route is long or crosses an LGA.
- Inter-state journeys may use variable partner/hub handoffs; do not hard-code one universal route.
- Administrative State/LGA identity, reference boundaries, operational service zones, route availability, provider capacity and pricing are separate concepts.
- A rate does not prove capacity or serviceability. The backend must fail closed when a required eligibility or pricing condition is unresolved.
- Assignment is not custody. Handover and recipient confirmation are separate, auditable transitions.

## Current status — 30 November 2026

This is a status summary, not a release certification.

| Evidence area | Current recorded position |
|---|---|
| Backend source | Main includes PR #371 (`6cf582b2ab971ea0bea95c000bdd3af7a1acbf73`), which added the explicit Osun-only provisional operational-scope workflow. Render production deployed this commit on 30 November 2026. |
| Production deployment | The 29 November read-only production audit identified deployed commit `c10de7340e6c1c82c5203b7380144d6cdca53ab6`. Do not assume production is running the latest main commit. |
| Automated tests | PR #371's exact head passed six GitHub checks: four Nigeria geometry diagnostics plus Prisma/OpenAPI validation, disposable PostgreSQL migrations and API/PostgreSQL integrity tests. |
| Prisma validation | PR #371 passed Prisma schema validation, OpenAPI validation, migration application/history checks and schema-drift checks against disposable PostgreSQL. |
| Open pull requests | PR #370 was closed unmerged as superseded by the Osun-wide implementation in PR #371. The complete pending crosswalk importer is being rebuilt independently from current `main`; no open PR is assumed until a fresh reviewed PR is opened. |
| Production boundary readiness | The national GRID3 dataset remains PENDING and unattested. The Osun scope is implemented and deployed but is not enabled in production. The production Render service uses build command `yarn` and start command `npm run start`; neither runs `prisma migrate deploy`. Apply migration `20261130130000_provisional_admin_operational_scopes` explicitly, verify migration status and the exact pinned dataset, then an active ADMIN or PLATFORM_OWNER must enable Osun through the new endpoint. No service zone has been activated by this scope change. Other States remain blocked. |
| Payments and external transfers | Payment initialization remains disabled. Internal payable, earning and reconciliation records do not initiate external transfers. Refund provider submission and external payouts remain separately gated. |
| End-to-end acceptance | Passing source tests do not establish production data correctness, deployed API compatibility, browser acceptance, staging acceptance or live operational readiness. |

The historical [21 November implementation-status record](docs/current-implementation-status.md) and [27 November verification record](docs/verification-baseline-2026-11-27.md) remain historical evidence. Their dates and counts must not be presented as the current baseline. The 29 November test result above is user-reported evidence and has not been independently rerun in this documentation task.

## Engineering workstreams

### Geography and serviceability
- [GEO readiness and route-pricing audit](docs/geo-readiness-and-route-pricing-audit.md)
- [Nigeria reference geography](docs/nigeria-geography-reference-data.md)
- [Administrative boundary reference roadmap](docs/sb-02-administrative-boundary-reference-roadmap.md)
- [Nigeria candidate adjudication register — 30 November 2026](docs/geography/nigeria-candidate-adjudication-register-2026-11-30.md)
- [Nigeria LGA geometry human-review protocol](docs/geography/nigeria-lga-human-review-protocol-2026-11-30.md)
- [Nigeria source-lineage evidence review](docs/geography/nigeria-source-lineage-evidence-review-2026-11-30.md)
- [Controlled identity mapping](docs/geo-08a-controlled-administrative-identity-mapping.md)
- [Controlled boundary attestation](docs/geo-08b-controlled-dataset-attestation.md)
- [Attested canonical-snapshot freshness](docs/geo-08c-attestation-snapshot-freshness.md)
- [Operational service-zone activation](docs/geo-09-controlled-operational-zone-activation.md)
- [Scoped provisional Osun administrative geography](docs/geo-10-scoped-provisional-administrative-geography.md)
- [Complete pending Nigeria crosswalk import](docs/geo-11-pending-nigeria-crosswalk-import.md)

Reference geography is not automatically operational coverage. The nationwide verified path still requires approved mappings and human attestation. A separate, hash-pinned provisional operational scope is implemented for Osun only; it preserves PENDING identity mappings, does not certify legal boundaries, and does not activate service zones. Production enablement remains blocked until the additive migration is applied and the scope is explicitly enabled. Service-zone geometry, availability, route eligibility and pricing remain separate gates.

### Customer booking, pricing and delivery
- [Sender-to-delivery workflow](docs/sender-to-delivery-workflow-readme.md)
- [Pricing contract and workflow boundaries](docs/sfw-04d-pricing-contract-and-workflow.md)
- [Quote acceptance and stale-state integrity](docs/sfw-05-quote-acceptance-stale-state.md)
- [Platform-operated route pricing](docs/platform-operated-route-pricing.md)
- [Platform route weight bands](docs/platform-route-weight-bands.md)

### Admin, partner and hub governance
- [Admin and Hub Management contract audit](docs/admin-hub-management-audit.md)
- [Partner and Geography contract audit](docs/ah-5-contract-audit.md)
- [Admin authorization foundation](docs/ADM-01-admin-authorization-foundation.md)
- [Admin/partner identity separation](docs/ADM-10C-platform-admin-partner-separation.md)
- [Independent agreement approval](docs/ADM-11B-agreement-approval-separation.md)
- [Concurrent rate-card version allocation](docs/ADM-11B2-concurrent-rate-card-version-allocation.md)

A documented governance design is not proof that its role, permission or maker-checker behavior is fully persisted and enforced. Verify the current schema, routes, service checks and adversarial tests before describing a governance control as complete.

### Driver, hub execution and dispatch
- [Driver and Vehicle Operations](docs/driver-vehicle-operations-readme.md)
- [Hub-assisted execution readiness](docs/hub-assisted-execution-readiness-design.md)
- [HAT dispatch automation policy](docs/hat-dispatch-automation-policy.md)
- [HAT-08 acceptance plan](docs/hat-08-acceptance.md)
- [HAT-09 package attribution](docs/hat-09-package-attribution.md)

Do not equate executor selection with automated dispatch. Readiness, executor selection, dispatch initiation, offer expiry/retry, reassignment, custody and final delivery are separate capabilities and acceptance gates.

### Integrations
- [Generic Logistics Integration API](docs/integrations/generic-logistics-integration-v1.md)
- [MarketIQ contract v2](docs/integrations/marketIQ-v2.md)
- [Integration delivery closure](docs/integrations/li-02g-c1a-end-to-end-delivery-closure.md)
- [Integration stop/return commands](docs/integrations/li-02g-c2-stop-return-commands.md)

### API and data integrity
- [OpenAPI contract](docs/openapi.yaml)
- [API contract overview](docs/api-contracts.md)
- [Database integrity and migration strategy](docs/database-integrity.md)
- [Technical foundation](docs/technical-foundation.md)
- [Current implementation status — historical 21 November checkpoint](docs/current-implementation-status.md)

## Geography evidence and service-region readiness

- [Nigeria source-lineage and geometry evidence review](docs/geography/nigeria-source-lineage-evidence-review-2026-11-30.md) — diagnostic comparison, provenance limitations and human-review priorities; no identity approvals.
- [Osun crosswalk evidence review — 30 November 2026](docs/geography/nigeria-osun-crosswalk-evidence-review-2026-11-30.md) — 31-candidate evidence triage, official Osun LGA inventory, spatial divergence findings and explicit no-approval disposition.
- [Osun source-owner evidence request](docs/geography/osun-source-owner-evidence-request-2026-11-30.md) — prepared request to the State Ministry, State Surveyor General, OSGOF/NPC and GRID3; not sent.
- [Nigeria National Geospatial Repository evidence request](docs/geography/nigeria-national-geospatial-repository-evidence-request.md) — draft source-owner request and receipt/validation checklist; not yet sent.
- [Nigeria boundary human-review package](https://github.com/Olexxee/Logistic-Hub/pull/367) — source geometry and review registers; diagnostic only.

These records do not authorize canonical geography changes, dataset attestation or service-zone activation. Keep GEO-08A, GEO-08B and GEO-09 gates in force.

## Runtime and deployment

The current Render deployment model is one Web Service:

- Build: `npm install`
- Start: `npm start`

The API and the two in-process workers share the same Prisma client. Do not create a separate worker service for this deployment model without an explicit architecture decision.

The production API URL previously recorded for this project is [https://logistic-hub-w4ma.onrender.com](https://logistic-hub-w4ma.onrender.com). A live URL or successful deployment status does not by itself prove the current commit, environment configuration, migrations or complete workflow acceptance.

## Local development and validation

Use the repository's declared scripts and the Node version pinned by the project:

```bash
npm install
npm test
npm run api:validate
npm run db:validate
npm start
```

Check `package.json` before assuming a script or command exists. Record the exact commit, runtime version, command, result, skipped tests and environment for every verification run.

## Release and safety rules

- Do not merge to `main`, deploy, apply production migrations or mutate production data without explicit repository-owner approval.
- Never manually set a boundary dataset to VERIFIED, fabricate verification evidence or auto-approve identity mappings.
- Never bypass canonical boundary, hierarchy, topology or service-zone activation checks to make a zone appear ready.
- Do not enable live payments, provider refunds, driver payouts or partner remittances without explicit approval and their separate release gates.
- Preserve immutable accepted-quote, custody, assignment and financial evidence.
- A passing test suite, successful build, merged PR or live deployment is not interchangeable with end-to-end operational acceptance.

## Documentation maintenance

Detailed workstream decisions belong in their dedicated documents. Keep this README as the repository entry point and current status summary. When implementation changes, update the relevant workstream record and its acceptance evidence; do not append another undated progress diary to this file.


## Nigeria boundary review — Osun-scoped verification

The identity-mapping verifier supports an Osun-only review pass without treating the national dataset as verified:

```bash
npm run db:verify:nigeria-boundary-identity-mapping -- --state-code=NG-OS --json
```

The scoped report requires one Osun State source feature and 30 child LGA features, approved mappings, unique canonical targets, approved parent-State linkage, reviewer metadata, and the pinned canonical snapshot identity. It reports `OSUN_SCOPE_VERIFIED` or `OSUN_REVIEW_REQUIRED` separately from `NATIONAL_DATASET_REVIEW_REQUIRED`. Nationwide verification remains a separate gate.

The review service pins the canonical snapshot key (`NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06`) independently from its SHA-256 digest. Review rejects canonical snapshot drift. The digest is retained under mapping evidence as `canonicalSnapshot.digest` and included separately in audit metadata.

This is repository-side verification only. It does not approve mappings, attest the national dataset, enable an operational scope, or alter service zones, availability, or tariffs. Production verification requires confirmed access to the exact PostgreSQL database used by the deployed production service.


## Osun adjudication and reviewed operational-scope workflow

The nationwide adjudication register must be built from the pinned GRID3/OCHA source artifacts and the current spatial-overlay audit before generating the Osun-only worklist.

1. Download the `nigeria-lga-spatial-overlay-audit.zip` artifact from [the pinned CI audit run](https://github.com/Olexxee/Logistic-Hub/actions/runs/46501545036).
2. Extract `nigeria-lga-spatial-overlay-audit.json` to `data/reference/nigeria/nigeria-lga-spatial-overlay-audit.json`.
3. Ensure the pinned GRID3 and OCHA GeoJSON source files and manifests are present locally.
4. Run:

```bash
npm run db:build:nigeria-crosswalk-adjudication-register
npm run db:build:nigeria-crosswalk-adjudication-review -- --state-code=NG-OS
```

The scoped review-plan command validates the complete nationwide register first, then emits a State-scoped Osun worklist containing one State and 30 GRID3 LGA identities. Each item includes source feature IDs/codes, source geometry hashes, canonical candidate IDs/codes, parent relationships, spatial findings, name evidence, duplicate/conflict flags, evidence references, and pending review status. Candidate confidence is explicitly `NOT_SCORED`; neither name similarity nor IoU grants approval. The builder requires the candidate draft's canonical snapshot digest to match the current pinned 2026.06 digest.

The review endpoint remains the sole human decision path. Review the Osun State first. Approve dependent LGAs only after the State mapping is approved, with distinct authoritative evidence, a spatial assessment, rationale, reviewer identity, and timestamp. Final decisions cannot be silently overwritten; a separate audited supersession workflow is required.

The existing operational-scope enable endpoint supports two explicit modes:

- `mode: "PROVISIONAL"` (default): preserves the legacy pending-only workflow and requires the pinned crosswalk SHA-256.
- `mode: "REVIEWED"`: requires one approved Osun State mapping and exactly 30 approved Osun LGA mappings. It verifies the current canonical snapshot, source version, source geometry hashes, unique source/target identities, parent hierarchy, reviewer identity/timestamp, rationale, and independent evidence. It never updates mapping rows or falls back to provisional mode.

Reviewed-mode request body:

```json
{
  "stateCode": "NG-OS",
  "mode": "REVIEWED",
  "reason": "Enable Osun only after all 31 mapping decisions have passed independent human review."
}
```

Both modes remain Osun-only. The reviewed operation creates or updates only the operational-scope record and its audit event. It does not attest the nationwide dataset, enable another State, or modify service zones, availability, or tariffs. It is not to be invoked in production without separate explicit authorization.

The production read-only findings and exact inventory are recorded in [the 2026-11-30 production crosswalk audit](docs/geography/nigeria-production-crosswalk-audit-2026-11-30.md). The operational-scope migration is present in the repository but was not applied in production during that audit.
