# Nigeria crosswalk adjudication contract

## Purpose

The adjudication contract governs human decisions that connect a source administrative feature to a Logistic Hub canonical State or LGA. It is deliberately separate from source acquisition, inventory comparison, candidate generation, dataset attestation, and database persistence.

A decision links two distinct source namespaces:

- GRID3 operational administrative boundaries.
- OCHA Nigeria COD-AB.

Their feature IDs and codes are retained as source identifiers. Neither source identifier is interchangeable with a Logistic Hub canonical ID.

## Decision record

Each version 1 decision contains:

- `level`: `STATE` or `LGA`.
- `source`: primary source dataset key, feature ID, code, name and parent identity where applicable.
- `corroboratingSource`: the paired feature from the other dataset, with its own independent identifiers and parent identity.
- `canonical`: canonical State ID and, for LGAs, canonical LGA ID plus canonical parent State ID.
- `classification`: one of `EXACT_NAME_AND_HIERARCHY`, `NAME_VARIANT`, `STATUTORY_CHANGE`, `SPATIAL_CONFLICT`, or `UNRESOLVED_IDENTITY`.
- `nameVariants`: optional language-tagged aliases, with publisher and HTTPS source URL. Language tags use BCP 47-style tags; script, when supplied, uses ISO 15924-style four-letter script codes.
- `spatialAssessment`: `NOT_ASSESSED`, `CONSISTENT`, `MATERIAL_DIVERGENCE`, `POSSIBLE_LABEL_INVERSION`, or `NOT_COMPARABLE`. A consistent assessment requires a numeric overlap ratio from 0 to 1. A conflict must cite its spatial-audit finding and rationale.
- `evidence`: named publisher, HTTPS URL, evidence type, supported claims, and relevance rationale.
- `decision`: `PENDING`, `APPROVED`, `REJECTED`, or `UNRESOLVED`, with reviewer identity, timestamp and rationale for final decisions.

## Approval gates

- Names alone never establish identity. An `EXACT_NAME_AND_HIERARCHY` classification must have normalized matching labels in both source datasets and, for LGAs, matching normalized parent-State labels.
- Every approved decision needs identity evidence. Pending candidates may have an empty evidence list; they remain pending and are not approval-ready.
- LGA decisions additionally need parent-State evidence from at least two distinct publishers.
- A statutory change requires the legal instrument, source URL, effective date, rationale and evidence explicitly supporting legal effect.
- A name-variant classification requires at least one documented variant with language metadata and a source.
- A possible label inversion cannot be approved. It must first be resolved by revising the assessment based on authoritative evidence.
- A material spatial conflict requires an explicit disposition. The only dispositions accepted by this contract are `AUTHORITATIVE_EVIDENCE_RESOLVES_IDENTITY` and `DOCUMENTED_SOURCE_VINTAGE_DIFFERENCE`.
- Spatially unassessed or non-comparable pairs cannot be approved.
- Final approvals and rejections require reviewer user ID, valid review timestamp and rationale.
- A pending record cannot claim a completed reviewer decision. An explicitly unresolved record is a reviewed terminal outcome and requires reviewer identity, timestamp and rationale.

The validator returns structural validity only. It deliberately returns `identityVerified: false` and `approvalGranted: false`; the persistence and authorization layer must perform the actual controlled approval.

## Register accounting

The register validator rejects duplicate decisions for a source feature, multiple approved source pairs targeting the same canonical State/LGA, and incomplete source inventory accounting when expected feature counts are supplied. Every LGA decision must reference a paired State decision for both source datasets, and an approved LGA requires its parent-State decision to be approved first.

Every feature must eventually be represented by one decision record, including rejected and unresolved identities. A source feature without a defensible counterpart is represented as a one-sided `UNRESOLVED_IDENTITY` record; it must not be forced into a false pair. A complete register does not mean every feature is approved.

## Persistence boundary

The existing `AdministrativeBoundaryStateMapping` and `AdministrativeBoundaryLgaMapping` tables remain the persistence targets. Their `evidence` JSON field should hold this versioned decision record alongside source/canonical snapshot keys. The current implementation in this change is a pure validation contract only; it does not write to the database, create mapping rows, approve mappings, change canonical geography, modify ServiceZones, or alter booking behavior.

A later persistence/service change must enforce authorization, snapshot freshness, unique source/target constraints, reviewer attribution and transactional consistency. Dataset attestation and booking resolver activation remain separate gates.

## Commands

```bash
npm run test:nigeria-crosswalk-adjudication
```
