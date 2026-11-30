# Nigeria National Geospatial Repository — evidence acquisition request

**Prepared:** 30 November 2026  
**Project:** Logistic Hub — administrative geography and service-region readiness  
**Purpose:** Request source-owner evidence for a controlled, human-reviewed State/LGA reference crosswalk.  
**Status:** Draft for project-owner review and external transmission. Not sent.

## Intended recipients

**Primary technical authority:** Office of the Surveyor General of the Federation (OSGOF)  
**Repository collaboration channel:** National Population Commission (NPC)

The UN Geospatial Nigeria country record identifies OSGOF / Federal Surveys of Nigeria as the National Geospatial Information Authority and publishes the following official contact routes:

- Surveyor General of the Federation: Sgof@osgof.gov.ng
- Director contact listed by UN Geospatial: aaadebomahin@osgof.gov.ng
- Deputy Director contact listed by UN Geospatial: azeezafeez@osgof.gov.ng

These addresses are transcribed from the public UN Geospatial directory. Confirm current validity before sending. No recipient has been contacted by this document.

## Request

Dear Surveyor General / National Geospatial Repository Custodian,

Logistic Hub is conducting a controlled review of Nigeria's State and Local Government Area (LGA) reference geography for operational service coverage. We have identified material geometry and naming discrepancies between publicly available GRID3 and OCHA COD-AB administrative boundary products. We are not treating overlap scores, public catalogue labels or contributor lists as sufficient evidence to resolve administrative identity.

The Office of the Secretary to the Government of the Federation's circular of 24 January 2024 describes the National Geospatial Repository Database as containing National, State, LGA and Ward administrative boundaries and directs Federal MDAs to liaise with NPC for geospatial needs. The UN Geospatial Nigeria country record identifies OSGOF as the National Geospatial Information Authority and lists an administrative-units polygon dataset as validated, with temporal validity through 8 August 2024.

We respectfully request access to the repository's current State and LGA administrative-boundary release and its supporting provenance materials, or guidance on the formal process and authorized custodian from whom these materials may be obtained.

### Requested data

1. National, State and LGA polygon data covering Nigeria's 37 States (including FCT treatment) and 774 LGAs, in GeoPackage, File Geodatabase, Shapefile or GeoJSON format.
2. The exact dataset identifier, release/version number, publication date, effective/validity date and access date.
3. Stable feature identifiers and the official State/LGA code and name dictionary, including aliases, renamed units and historical identifiers.
4. Parent-child hierarchy and the treatment of FCT Area Councils.
5. Coordinate reference system, datum, coordinate epoch if applicable, positional accuracy and topology/geometry specifications.
6. Source lineage: originating survey, agency, source maps or imagery, scale/resolution, transformations, digitization and generalization procedures.
7. Legal or administrative basis for the boundaries, including relevant gazettes, statutes, boundary commission decisions, survey plans or other instruments where available.
8. Feature-level change history, including the nature and effective date of each change, and a statement identifying any changes since the 2020/2021 GRID3 operational release and the OCHA COD-AB 2019 humanitarian validity baseline.
9. Validation methodology behind the catalogue's “Validated” status, including validating authority, validation date, acceptance criteria and known limitations.
10. A clear statement on whether the repository geometry or attributes reuse, derive from, transform, reconcile or replace OCHA COD-AB, GRID3, eHealth Africa, UN Cartographic Section or other source products.
11. Dataset checksum (SHA-256 preferred), license/terms of use, attribution requirements and any restrictions on commercial operational use.
12. If direct distribution is not possible, the official API endpoint, map service, download procedure, access application form or responsible contact.

### Intended use and safeguards

The data will be used as evidence in a State/LGA identity and geometry review for service-region configuration. It will not be represented as legal advice or used to adjudicate disputed boundaries without the relevant legal/administrative instrument and qualified human review.

We will preserve source files, hashes, metadata and lineage; keep unresolved mappings unresolved; and maintain an auditable record of reviewer, evidence, decision and rationale. We will not infer legal authority from geometric similarity alone.

Please advise whether OSGOF or NPC is the appropriate custodian for this request and whether a formal institutional request, data-use agreement or fee applies.

Yours faithfully,

**Logistic Hub — Geography and Platform Engineering**

## Evidence checklist on receipt

Do not mark this request as satisfied until the following have been checked:

- [ ] Received from an authenticated OSGOF/NPC channel or an explicitly authorized data custodian.
- [ ] Original files retained without modification.
- [ ] SHA-256 computed for every received file.
- [ ] Dataset identity, version, release and effective dates recorded.
- [ ] Feature count reconciled against 37 States / 774 LGAs, with FCT hierarchy handled explicitly.
- [ ] CRS, datum and geometry encoding verified.
- [ ] Stable identifiers and parent-child hierarchy inspected.
- [ ] Source lineage and relationship to OCHA/GRID3 documented.
- [ ] Legal/administrative instruments or explicit absence thereof recorded.
- [ ] Change log and validation methodology assessed.
- [ ] License and operational-use rights reviewed.
- [ ] Independent geometry/topology diagnostics run without modifying source geometries.
- [ ] Human review register populated; no automatic identity approvals.

## Decision gate

Receipt of an official dataset does not automatically approve any mapping or activate any service region. Source authority, legal basis, feature identity, geometry quality, service-zone readiness and human attestation remain separate decisions. Existing GEO-08A, GEO-08B and GEO-09 controls remain mandatory.

## Public references

- UN Geospatial — Nigeria country record and National Geospatial Information Authority contacts: https://www.un.org/geospatial/en/data/nga
- OSGOF — Institutional mandate: https://osgof.gov.ng/introduction/
- OSGOF / SGF circular — Collaboration with NPC on National Geospatial Repository Electronic Portal Implementation, 24 January 2024: https://www.osgf.gov.ng/wp-content/uploads/2024/02/COLLABORATION-WITH-NATIONAL-POPULATION-COMMISSION-ON-GEO-SPATIAL-REPOSITORY-ELECTRONIC-PORTAL-IMPLEMENTATION.pdf
- OCHA COD-AB Nigeria: https://data.humdata.org/dataset/cod-ab-nga
- GRID3 Nigeria geospatial data catalogue: https://grid3.org/geospatial-data-nigeria
