# GEO Readiness and Admin Operations Pages

## Scope
This phase separates geographic activation, route tariff coverage, route availability, and dispatch coverage into independently understandable operational signals.

## Backend contract
The parcel service-zone readiness response reports corridor tariff records separately from geographic zone activation. For each zone it includes:
- total, draft, retired, and currently effective published route-rate records;
- distinct configured corridor count;
- corridors with effective pricing;
- corridors with effective route availability;
- available corridors without effective pricing.

The report summary also exposes platform-wide corridor counts. These metrics are informational and do not become service-zone activation prerequisites. Activation continues to enforce canonical administrative containment, zone boundary validity, service availability, parent geography status, and overlap policy.

## Admin information architecture
- Service Areas: service-zone records, boundaries, availability and activation.
- Geography: canonical reference geography and administrative-boundary verification and attestation report.
- Route Availability: directed corridor enablement and effective availability windows, independent of tariffs.
- Dispatch Coverage: driver-to-zone service coverage assignments, independent of route availability and tariff configuration.
- Platform Route Pricing: directed route tariffs, weight bands, publication and retirement.
- Operations Readiness: consolidated status with drill-down to the owning feature page.

Use modals only for focused inspection and contextual actions. Full workflows remain on their dedicated pages.

## Safety invariants
- No automatic approval of boundary identity mappings.
- No automatic attestation or digest backfill.
- No route tariff requirement for geographic zone activation.
- Draft, retired, expired, or unpublished tariffs do not count as effective pricing.
- Route availability is assessed independently from tariff existence.
- Driver coverage is not inferred from route pricing or route availability.

## Attestation report contract
The read-only Nigeria attestation report now includes the persisted source-feature record ID on every review row so an Admin review client can address the exact feature record. This does not grant approval or alter mappings. Attestation remains gated by a current report digest, a pending dataset, a zero-finding report and an active Admin actor.

## Validation
Run focused service-zone admin tests, then the complete backend suite and OpenAPI/route parity checks. Frontend validation includes TypeScript, build, responsive inspection and authenticated admin QA.
