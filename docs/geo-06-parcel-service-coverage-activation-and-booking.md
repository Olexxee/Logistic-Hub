# GEO-06 — Parcel service coverage activation and booking consistency

## Purpose

Make Admin service coverage activation, public service discovery, coordinate resolution, directed route availability and parcel booking use one coherent service-availability and geographic-overlap contract. This phase does not activate production zones, create route availability, publish tariffs, or change production data.

## Domain contract

A parcel booking is serviceable only when both coordinates independently resolve to active Nigerian service zones whose parent geography is active, whose boundaries are valid, and whose `PARCEL_DELIVERY` availability is effective at the evaluation time. Coordinate resolution uses a verified nationwide administrative snapshot or an explicitly enabled, hash-pinned provisional State scope. The current provisional allowlist is Osun (`NG-OS`) only.

A service zone may support multiple service types. Availability is evaluated independently by service type. Enabling parcel delivery must not enable rides or another service.

Service availability windows use the half-open interval `[startsAt, endsAt)`:
- `startsAt` is inclusive;
- `endsAt` is exclusive;
- an availability record is no longer effective at the exact `endsAt` timestamp.

Parcel geography has one narrow overlap exception already implemented in coordinate resolution: a same-State LGA-specific zone may override a containing state-wide fallback. The LGA-specific zone must be fully contained by the state-wide polygon. Same-level overlaps, cross-State overlaps and non-contained overlaps remain ambiguous/blocking. This is not a general parent/child hierarchy.

Zone activation is distinct from corridor activation. A zone may be active and geographically serviceable without any directed commercial route being enabled. A parcel booking draft may preserve shipment details without a firm quote; quote assessment and acceptance must require the directed route and a matching published tariff.

## Source audit findings

1. Zone activation and parcel coordinate resolution already permitted a contained same-State LGA-specific override of a state-wide fallback.
2. Directed route availability activation previously rejected every overlapping endpoint, including the permitted LGA/state-wide fallback relationship. This contradicted zone activation and booking-time resolution.
3. Availability expiry semantics were inconsistent: Admin readiness/activation and public discovery treated `endsAt === now` as effective, while parcel booking resolution and route availability treated it as expired.
4. Admin readiness currently computes inactive-candidate activation conflicts before finalizing `zoneActivationReady`; GEO-05's older warning that it did not do so was stale against the current source.
5. Parcel booking draft creation intentionally does not require an enabled corridor or published tariff. The customer quote flow is the commercial gate. Do not collapse draft creation, quote eligibility, and dispatch readiness into one status.

## Implementation in this phase

- Added shared service-availability helpers for the half-open effective-window rule and Prisma filter.
- Reused the shared window rule in Admin activation/readiness, public service discovery, parcel coordinate resolution, parcel location assessment and directed route availability.
- Added a pinned provisional administrative crosswalk and an explicit Osun-only operational scope. Pending mappings remain pending; provisional acceptance is represented by a separate audited scope record and is never treated as nationwide verification.
- Extracted the existing permitted nested parcel-zone overlap rule into the shared coordinate-resolution module.
- Reused that overlap rule in Admin zone activation and directed route-availability activation.
- Added tests for exact expiry boundaries, public discovery query semantics, permitted LGA fallback corridors, and rejection of same-level overlapping zones.

## Acceptance and verification

Run from the backend repository using the project's supported Node version:

```powershell
node --test src/modules/geography/service-availability.test.js
node --test src/modules/geography/service-zones.service.test.js
node --test src/modules/platform-route-pricing/platform-route-pricing-availability.test.js
node --test test/service-zones-readiness.test.js
node --test test/geo03-service-zone-resolution.test.js
npm test
npm run db:validate
npm run api:validate
```

The targeted tests must prove:
- availability is effective immediately before `endsAt`, but not at or after it;
- public discovery and booking resolution use the same service-availability window;
- an LGA zone fully contained in its same-State state-wide fallback can be used as a route endpoint;
- same-level and cross-State overlaps still block route activation;
- inactive candidate readiness and activation mutation agree;
- route availability and tariff publication remain separate from zone activation;
- booking draft creation remains separate from quote and dispatch readiness.

No production zone, boundary, service availability, route availability or tariff is activated by this phase. Hosted deployment is not evidence of these behaviors; live acceptance must use explicitly selected test coordinates and a read-only configuration review before any controlled operational activation.

## Deferred work

- Admin UI workflow diagnostics that explain endpoint readiness, directed route state, tariff coverage and dispatch capacity in one place.
- Canonical parcel-category catalogue audit across customer, integration, partner and hub-assisted pricing.
- Service-type-specific route availability and ride coverage audit. The present implementation is deliberately parcel-first.
- Staging/live acceptance for representative Ife/Osogbo coordinates and all intended launch zones.
