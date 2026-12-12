# GEO-MULTI-05 — Operational boundary diagnostics

**Status:** Implementation in progress.  
**Base:** GEO-MULTI-04 merged to `main` at `86507e6dc82fc84aee264a6088d048016d511f04`.  
**Scope:** Read-only Admin diagnostics for the existing Delyx and Emerson parcel zones, including multi-LGA scope and association inventory.  
**Production safety:** No production database writes, migrations, approvals, zone activation, association assignment, geometry changes, or service availability changes.

## Audit findings

- The canonical boundary diagnostics query searched for the misspelling `Delxy`, so the Delyx zone could be omitted from the report.
- The diagnostics query did not select `coverageScope` or `lgaAssociations`, so it could not report selected-LGA coverage correctly.
- The Admin readiness endpoint already reports selected-LGA associations, but the canonical-boundary diagnostics endpoint is the focused source inventory used for boundary reconciliation.

## Corrections

- Search for Delyx by its correct name and known zone code, and retain Emerson matching by name and known code.
- Include `coverageScope` and the selected LGA IDs/codes/names in the diagnostic response.
- Treat a zone as having LGA assignment when either legacy `lgaId` or explicit associations exist.
- Extend the OpenAPI response contract and regression tests.
- Keep the endpoint read-only and ADMIN-protected; do not return polygon geometry or raw verification checksums.

## Acceptance

- Delyx and Emerson are both returned by the diagnostics query.
- Delyx multi-LGA associations are visible even when legacy `lgaId` is null.
- State-wide and legacy single-LGA output remains compatible.
- Endpoint access remains restricted to ADMIN.
- No production writes or operational activation occur.
