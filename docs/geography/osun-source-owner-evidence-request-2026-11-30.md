# Osun State — administrative boundary and LGA identity evidence request

**Prepared:** 30 November 2026  
**Status:** Draft for project-owner review and external transmission; not sent  
**Purpose:** Obtain authoritative Osun State evidence to adjudicate the GRID3-to-canonical State/LGA candidates without inferring identity from names or polygon overlap.

## Intended recipients

1. **Osun State Ministry of Local Government and Chieftaincy Affairs** — primary administrative identity and LGA register confirmation. The Ministry's official mandate includes local-government administration and compliance with local-government laws.
2. **Office of the Surveyor General, Osun State** — primary geospatial custodian for State/local-government mapping, boundary plans, survey records, and spatial datasets.
3. **Office of the Surveyor General of the Federation (OSGOF) / National Geospatial Repository custodian** — federal baseline and lineage evidence, coordinated with the National Population Commission (NPC).
4. **GRID3** — source-owner confirmation for the exact operational LGA layer and feature-level lineage.

## Public contact routes to verify before sending

- Osun State Government general enquiries: `admin@osun.gov.ng`; Bola Ige House, State Secretariat, Abere, Osogbo; public switchboard `+234 801 234 5678`. Ask that the request be routed to the Ministry and Office of the Surveyor General. Source: https://www.osunstate.gov.ng/directory/about/
- Ministry of Local Government and Chieftaincy Affairs: State Secretariat, Osogbo. Official ministry page: https://www.osunstate.gov.ng/mdas/ministries-2/local-government-and-chieftaincy-affairs/
- Office of the Surveyor General, Osun State: State Secretariat, Abere, Osogbo. Official mandate and office page: https://www.osunstate.gov.ng/ministries/office-of-surveyor-general/
- OSGOF / National Geospatial Repository: `Sgof@osgof.gov.ng`; public directory also lists `aaadebomahin@osgof.gov.ng` and `azeezafeez@osgof.gov.ng`. Verify current validity and routing before sending. Source: https://www.un.org/geospatial/en/data/nga
- GRID3: `info@grid3.org`. Source: https://grid3.org/resources/faq

No recipient has been contacted by this document. No email address is inferred where an official source does not publish one.

## Draft request

**Subject:** Request for authoritative Osun State LGA register, boundary data, and source-version confirmation

Dear Permanent Secretary / Surveyor General,

Logistic Hub is conducting a controlled review of State and Local Government Area (LGA) reference geography for service-region configuration. We are reviewing one Osun State candidate and 30 LGA candidates currently held as pending. No candidate has been approved, no boundary dataset has been attested, and no operational scope has been enabled.

The Osun State Government's *State Development Plan 2023–2050* distinguishes the 30 constitutionally established LGAs from State-created Local Council Development Areas (LCDAs), Area Councils and Administrative Offices. Its Appendix 10 lists 30 LGAs. A Ministry of Local Government circular dated 26 August 2025 is addressed to heads of the 30 Local Councils and the Area Office. We are using these as administrative identity/count references only, not as georeferenced boundary certification.

We have also identified material internal LGA polygon allocation differences between the pinned GRID3 Nigeria Operational LGA Boundaries and OCHA COD-AB source snapshots. We are not treating spatial overlap, name similarity, or a catalogue review date as proof of legal identity.

We respectfully request the following information, or referral to the authorized custodian.

### A. Official Osun LGA identity register

1. The current authoritative list of Osun's constitutionally established LGAs, including official names, official codes, parent State code, and any aliases or historical spellings.
2. Confirmation that LCDAs, Area Councils, and Administrative Offices are separate administrative categories and must not be substituted for the 30 constitutional LGAs in an LGA-level national reference dataset.
3. Confirmation of the official forms of the names where public documents differ, particularly:
   - Atakunmosa East / Atakumosa East
   - Atakunmosa West / Atakumosa West
   - Ayedaade / Ayedade / Aiyedade
   - Ayedire / Aiyedire
   - Ilesa East / Ilesha East
   - Ilesa West / Ilesha West
   - Odo Otin / Odo-Otin
   - Ola Oluwa / Ola-Oluwa
4. The legal or administrative instruments establishing the 30 LGAs and any subsequent boundary, name, code, or parentage changes. Please identify the relevant Constitution schedule, gazettes, laws, boundary commission decisions, survey plans, or official resolutions.
5. The effective date and custodian of the current official register.

### B. Authoritative geospatial evidence

1. The latest authoritative Osun State and 30 LGA polygon dataset, preferably GeoPackage, File Geodatabase, Shapefile, or GeoJSON.
2. Dataset title, custodian, stable version/release ID, publication date, effective/validity date, retrieval date, CRS/datum, scale or positional accuracy, and geometry specification.
3. Stable State/LGA feature IDs and codes, parent-child hierarchy, and the exact mapping between feature IDs and the official LGA register.
4. Source maps, survey plans, gazettes or legal boundary instruments underlying the polygons, where available.
5. Feature-level change history, including geometry, name, code, parent, or boundary changes and their effective dates.
6. SHA-256 checksums or another reproducible integrity mechanism for the supplied files.
7. A statement identifying whether the supplied geometry is official, operational, indicative, generalized, or derived from another publisher's source.

### C. Reconciliation of the current candidate set

Please confirm or correct the following proposed GRID3-to-canonical candidate pairs. These are candidate identifiers, not proposed legal conclusions:

| GRID3 source code | GRID3 source name | Current canonical candidate code | Current canonical candidate name |
|---|---|---|---|
| 30001 | Ayedade | NG030001 | Aiyedade |
| 30002 | Ayedire | NG030002 | Aiyedire |
| 30003 | Atakunmosa East | NG030003 | Atakumosa East |
| 30004 | Atakunmosa West | NG030004 | Atakumosa West |
| 30005 | Boluwaduro | NG030005 | Boluwaduro |
| 30006 | Boripe | NG030006 | Boripe |
| 30007 | Ede North | NG030007 | Ede North |
| 30008 | Ede South | NG030008 | Ede South |
| 30009 | Egbedore | NG030009 | Egbedore |
| 30010 | Ejigbo | NG030010 | Ejigbo |
| 30011 | Ife Central | NG030011 | Ife Central |
| 30012 | Ife East | NG030012 | Ife East |
| 30013 | Ife North | NG030013 | Ife North |
| 30014 | Ife South | NG030014 | Ife South |
| 30015 | Ifedayo | NG030015 | Ifedayo |
| 30016 | Ifelodun | NG030016 | Ifelodun |
| 30017 | Ila | NG030017 | Ila |
| 30018 | Ilesha East | NG030018 | Ilesha East |
| 30019 | Ilesha West | NG030019 | Ilesha West |
| 30020 | Irepodun | NG030020 | Irepodun |
| 30021 | Irewole | NG030021 | Irewole |
| 30022 | Isokan | NG030022 | Isokan |
| 30023 | Iwo | NG030023 | Iwo |
| 30024 | Obokun | NG030024 | Obokun |
| 30025 | Odo Otin | NG030025 | Odo-Otin |
| 30026 | Ola Oluwa | NG030026 | Ola-oluwa |
| 30027 | Olorunda | NG030027 | Olorunda |
| 30028 | Oriade | NG030028 | Oriade |
| 30029 | Orolu | NG030029 | Orolu |
| 30030 | Osogbo | NG030030 | Osogbo |

We request a feature-level confirmation, not a blanket endorsement of the entire list. If a candidate is incorrect, please identify the correct official feature and provide the supporting evidence. If the official custodian cannot confirm a feature, please say so explicitly.

### D. Specific spatial discrepancies for review

The independent diagnostic overlay found:
- Seven same-name LGA pairs with IoU below 0.50: Boripe, Ede North, Ife North, Ilesha East, Ilesha West, Irepodun and Olorunda.
- Six reciprocal different-name spatial leads: Ayedade/Aiyedade, Ayedire/Aiyedire, Atakunmosa East/Atakumosa East, Atakunmosa West/Atakumosa West, Odo Otin/Odo-Otin and Ola Oluwa/Ola-oluwa.
- Material cross-source allocation differences for several neighbouring LGAs.

These findings are available in the accompanying technical review. They are diagnostic only. We request source-owner clarification of the applicable boundary edition and any known historical or administrative changes; we do not ask the recipient to accept an overlap score as an identity determination.

### Intended use and safeguards

The data will be used to reconcile a canonical State/LGA reference inventory and support a separate, controlled service-zone readiness process. It will not be represented as legal advice. We will preserve original source files, metadata and hashes; retain unresolved mappings as pending; and record reviewer identity, evidence, decision and rationale. We will not change canonical mappings or operational coverage based solely on polygon similarity.

Please advise the proper custodian, formal request process, data-use conditions, and whether a data-use agreement or fee applies.

Yours faithfully,

**Logistic Hub — Geography and Platform Engineering**

## Receipt checklist

- [ ] Received through an authenticated official channel.
- [ ] Custodian and authority to provide the data confirmed.
- [ ] Original files retained unchanged and SHA-256 computed.
- [ ] Version, effective date, CRS, scale/accuracy, and source lineage recorded.
- [ ] Official 30-LGA name/code register reconciled.
- [ ] LCDA / Area Council / Administrative Office categories kept separate from constitutional LGAs.
- [ ] Legal instruments and feature-level change history received or their absence explicitly recorded.
- [ ] Every candidate mapping checked individually against official feature identifiers.
- [ ] Spatial diagnostics rerun against the received source without modifying original geometries.
- [ ] Independent reviewer and second reviewer assigned for disputed/high-impact cases.
- [ ] No mapping approval entered until evidence and reviewer gates pass.

## Decision gate

Receipt of a response or dataset does not automatically approve any mapping, attest the nationwide dataset, or activate an Osun operational scope. State identity, LGA identity, boundary validity, canonical mapping, dataset attestation, operational service-zone readiness and commercial pricing remain separate gates.
