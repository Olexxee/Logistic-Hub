# Nigeria administrative geometry — source-lineage and third-source evidence review

**Date:** 30 November 2026  
**Status:** Diagnostic evidence only; no human identity decisions or approvals  
**Inputs:** Merged PR #367 human-review artifact, generated 30 November 2026  
**Purpose:** Extend the GIS review package with source-governance findings and a cautious OCHA–OSGOF comparison. This document does not select an authoritative geometry.

## Executive findings

1. The three supplied LGA geometry layers and both State layers pass basic geometry validity checks: no empty or invalid geometries were found. This is a structural check, not proof of correct boundaries, topology, legal validity or identity.
2. GRID3's public catalogue currently lists its Nigeria LGA and State products as December 2020 releases. Its ArcGIS layer describes the LGA product as operational and released in March 2021. The dates describe catalogue/release metadata, not a legal boundary instrument or a documented 2024 geometry revision.
3. OCHA COD-AB metadata says the Nigeria boundaries were created and last edited before publication on 1 October 1996, with validity for humanitarian use from 17 April 2019. Its 30 October 2025 entry is an accuracy/completeness review date; OCHA's review process can result in no change.
4. OSGOF is named as a COD-AB source contributor and is also the national geospatial authority associated with a government-directed National Geospatial Repository. Its presence in COD-AB therefore does not make the supplied OSGOF reference layer an independent third-party adjudicator.
5. An exploratory same-normalized-State-and-LGA-name join between the supplied OCHA and OSGOF layers produced 715 one-to-one pairs, 59 OCHA features without a unique exact normalized-name counterpart, a median IoU of 0.9023, and 30 pairs below 0.50 IoU. These are screening results only. The join does not prove feature identity or source independence; spelling, alias, code and source lineage issues remain.
6. No source-owner change log, authoritative gazette/legal boundary instrument, or signed human reviewer decision was present in the artifact. Consequently, no crosswalk decision is approved by this review.

## Geometry structural checks

All source geometries were loaded from the exact PR #367 artifact. Validity was checked using Shapely 2.1.2. LGA area comparisons were transformed from EPSG:4326 to EPSG:6933 before computing IoU.

| Layer | Features | Invalid | Empty | Multipart |
|---|---:|---:|---:|---:|
| GRID3 LGA | 774 | 0 | 0 | 25 |
| OCHA LGA | 774 | 0 | 0 | 12 |
| OSGOF reference LGA | 774 | 0 | 0 | 15 |
| GRID3 State | 37 | 0 | 0 | 0 |
| OCHA State | 37 | 0 | 0 | 2 |

Multipart geometries are not errors by themselves. Holes, islands, coastlines and disconnected territories require visual inspection. Validity does not establish that a polygon represents the right LGA.

## Source evidence and interpretation

### GRID3

GRID3's Nigeria catalogue, marked updated October 2026, lists:
- LGA: GRID3 NGA – Operational LGA Boundaries (December 2020)
- State: GRID3 NGA – Operational State Boundaries (December 2020)
- Ward: Operational Wards v4.0 (October 2026)

The underlying ArcGIS metadata describes the LGA layer as country-wide *operational* LGA boundaries released in March 2021. A separate service metadata edit timestamp is not a per-feature geometry change log. Do not infer that an April 2024 service edit changed LGA boundaries without a source-owner change record.

### OCHA COD-AB

The available Nigeria COD-AB record identifies:
- Admin 1: 37 States; Admin 2: 774 LGAs.
- Boundary creation date: 1 October 1996.
- Last edit before publication: 1 October 1996.
- Validity for humanitarian use: 17 April 2019.
- Review for accuracy and completeness: 30 October 2025.
- Contributors/publishers include OCHA Nigeria and OSGOF, eHealth and UN Cartographic Section.

OCHA guidance calls for periodic review and allows the outcome to be “requires no changes.” A review date is not evidence that polygon coordinates were updated. Obtain the review outcome and actual source-version/change manifest.

### OSGOF / National Geospatial Repository

An official Office of the Secretary to the Government of the Federation circular dated 24 January 2024 describes the National Geospatial Repository Database as covering national, State, LGA and Ward administrative boundaries. It directs relevant MDAs, including OSGOF, to liaise with the National Population Commission and use the repository as baseline data for mapping.

This is a significant official evidence lead, but the circular is not itself a boundary dataset, gazette or signed feature-level identity crosswalk. Obtain the actual repository export, its custodian, release/version, CRS, feature identifiers, legal/source basis, change history and access date before using it to adjudicate a disputed polygon.

## OCHA–OSGOF exploratory comparison

Method:
- Match only by normalized State name + normalized LGA name (case, diacritics, spaces and punctuation removed).
- Retain only unique one-to-one name matches.
- Compute polygon IoU after transforming both geometries to EPSG:6933.
- Do not use the OSGOF feature code as an identity key in this exploratory comparison; code schemes and name-to-code allocations require independent reconciliation.
- This is not an independent-source test. OSGOF is listed among the OCHA COD-AB contributors.

Results:
- 715 unique normalized-name pairs.
- 59 OCHA features without a unique normalized-name counterpart in OSGOF.
- Median IoU: 0.9023.
- 63 matched pairs have IoU at least 0.99.
- 30 matched pairs have IoU below 0.50.

### Low-IoU name-matched cases (IoU below 0.50)

| State | LGA | OCHA p-code | OSGOF code | IoU |
|---|---|---|---|---:|
| Katsina | Safana | NG021032 | NGA021032 | 0.0000 |
| Katsina | Sandamu | NG021033 | NGA021033 | 0.0000 |
| Kaduna | Kajuru | NG019012 | NGA019012 | 0.0000 |
| Adamawa | Yola North | NG002020 | NGA002020 | 0.0000 |
| Kaduna | Kauru | NG019014 | NGA019014 | 0.0133 |
| Oyo | Ibadan North East | NG031007 | NGA031007 | 0.0244 |
| Cross River | Bakassi | NG009005 | NGA009004 | 0.0491 |
| Oyo | Ibadan South East | NG031009 | NGA031009 | 0.0518 |
| Adamawa | Yola South | NG002021 | NGA002021 | 0.0546 |
| Kebbi | Yauri | NG022020 | NGA022020 | 0.0687 |
| Oyo | Ogbomosho South | NG031022 | NGA031022 | 0.0844 |
| Kogi | Idah | NG023007 | NGA023007 | 0.2671 |
| Oyo | Ibadan North West | NG031008 | NGA031008 | 0.2846 |
| Oyo | Ibadan South West | NG031010 | NGA031010 | 0.2931 |
| Oyo | Oyo East | NG031029 | NGA031029 | 0.3116 |
| Kano | Kano Municipal | NG020021 | NGA020021 | 0.3360 |
| Kebbi | Kalgo | NG022012 | NGA022012 | 0.3573 |
| Kaduna | Kaduna South | NG019010 | NGA019010 | 0.3622 |
| Oyo | Ibadan North | NG031006 | NGA031006 | 0.3704 |
| Sokoto | Sokoto South | NG034017 | NGA034017 | 0.3920 |
| Osun | Isokan | NG030022 | NGA030022 | 0.4083 |
| Kano | Dala | NG020007 | NGA020007 | 0.4101 |
| Niger | Edati | NG027007 | NGA027007 | 0.4125 |
| Oyo | Afijio | NG031001 | NGA031001 | 0.4272 |
| Kano | Fagge | NG020012 | NGA020012 | 0.4601 |
| Oyo | Itesiwaju | NG031017 | NGA031017 | 0.4709 |
| Osun | Irepodun | NG030020 | NGA030020 | 0.4744 |
| Ondo | Ondo East | NG029015 | NGA029015 | 0.4814 |
| Kano | Gwale | NG020018 | NGA020018 | 0.4960 |
| Oyo | Ogbomosho North | NG031021 | NGA031021 | 0.4963 |

The zero and near-zero cases require immediate visual inspection of both source layers and their neighbouring LGAs. They may indicate different geometry allocations, a wrong same-name pairing, source-version divergence or an identifier/name issue. Do not choose a winner from IoU alone.

### OCHA features without a unique normalized-name counterpart in OSGOF (59)

| State | OCHA LGA | OCHA p-code |
|---|---|---|
| Abia | Isiukwuato | NG001008 |
| Abia | Obi Ngwa | NG001009 |
| Akwa Ibom | Abak | NG003001 |
| Akwa Ibom | Eastern Obolo | NG003002 |
| Akwa Ibom | Eket | NG003003 |
| Akwa Ibom | Esit - Eket | NG003004 |
| Akwa Ibom | Essien Udim | NG003005 |
| Akwa Ibom | Etim Ekpo | NG003006 |
| Akwa Ibom | Etinan | NG003007 |
| Akwa Ibom | Ibeno | NG003008 |
| Akwa Ibom | Ibesikpo Asutan | NG003009 |
| Akwa Ibom | Ibiono Ibom | NG003010 |
| Akwa Ibom | Ika | NG003011 |
| Akwa Ibom | Ikono | NG003012 |
| Akwa Ibom | Ikot Abasi | NG003013 |
| Akwa Ibom | Ikot Ekpene | NG003014 |
| Akwa Ibom | Ini | NG003015 |
| Akwa Ibom | Itu | NG003016 |
| Akwa Ibom | Mbo | NG003017 |
| Akwa Ibom | Mkpat Enin | NG003018 |
| Akwa Ibom | Nsit Atai | NG003019 |
| Akwa Ibom | Nsit Ibom | NG003020 |
| Akwa Ibom | Nsit Ubium | NG003021 |
| Akwa Ibom | Obot Akara | NG003022 |
| Akwa Ibom | Okobo | NG003023 |
| Akwa Ibom | Onna | NG003024 |
| Akwa Ibom | Oron | NG003025 |
| Akwa Ibom | Oruk Anam | NG003026 |
| Akwa Ibom | Udung Uko | NG003027 |
| Akwa Ibom | Ukanafun | NG003028 |
| Akwa Ibom | Uruan | NG003029 |
| Akwa Ibom | Urue-Offong/Oruko | NG003030 |
| Akwa Ibom | Uyo | NG003031 |
| Ekiti | Aiyekire (Gbonyin) | NG013002 |
| Ekiti | Efon | NG013003 |
| Imo | Unuimo | NG017027 |
| Jigawa | Birni Kudu | NG018004 |
| Jigawa | Kiri Kasamma | NG018018 |
| Kaduna | Markafi | NG019018 |
| Katsina | Matazu | NG021028 |
| Kogi | Ogori/Magongo | NG023015 |
| Kogi | Olamabolo | NG023018 |
| Nasarawa | Akwanga | NG026001 |
| Nasarawa | Awe | NG026002 |
| Nasarawa | Doma | NG026003 |
| Nasarawa | Karu | NG026004 |
| Nasarawa | Keana | NG026005 |
| Nasarawa | Keffi | NG026006 |
| Nasarawa | Kokona | NG026007 |
| Nasarawa | Lafia | NG026008 |
| Nasarawa | Nasarawa | NG026009 |
| Nasarawa | Nasarawa-Eggon | NG026010 |
| Nasarawa | Obi | NG026011 |
| Nasarawa | Toto | NG026012 |
| Nasarawa | Wamba | NG026013 |
| Osun | Aiyedade | NG030001 |
| Oyo | Atigbo | NG031004 |
| Plateau | Barikin Ladi | NG032001 |
| Yobe | Tarmua | NG036015 |

A missing exact-name counterpart is not proof that the feature is absent from the OSGOF layer; aliases, different naming conventions and spatially equivalent candidates must be investigated without auto-assigning identity.

## Priority human-review sequence

1. Obtain the actual National Geospatial Repository LGA/State release and metadata from the custodian. Establish whether it is derived from OCHA, GRID3, another source, or a distinct government survey.
2. Obtain the OCHA 2025 review outcome, the exact reviewed file/version and any geometry-change log. Reconcile the COD-AB contributor list and source history.
3. Obtain GRID3's feature-level edit/change history for the operational LGA layer. Confirm whether the April 2024 service edit affected geometry, attributes or only service metadata.
4. Review all 30 low-IoU OCHA–OSGOF cases and 59 name-unmatched features, beginning with zero/near-zero IoU and state clusters (especially Akwa Ibom and Nasarawa).
5. Continue the existing GRID3–OCHA 73 reciprocal different-name leads and the Osun neighbour-allocation audit. These remain separate evidence tracks.
6. Record reviewer, timestamp, source version/hash, legal/source evidence, decision and rationale in the controlled review register. Require a second reviewer for disputed or high-impact cases.
7. Keep unresolved cases unresolved. A source's official status does not automatically prove every polygon or identifier is correct.

## Evidence requests required to close lineage

- **National Population Commission / National Geospatial Repository custodian:** provide the 37-State/774-LGA source release, data dictionary, feature codes, release and validity dates, lineage statement, change log, CRS, accuracy statement, and any legal or survey basis.
- **OSGOF:** confirm its role in the COD-AB geometry and the National Geospatial Repository release; identify source surveys, transformations, dates and any amendments.
- **OCHA FIS / OCHA Nigeria:** provide the 30 October 2025 COD-AB review outcome, exact reviewed release hash, and whether any geometry/name/code changes were made.
- **GRID3 / CIESIN / eHealth Africa:** provide the operational LGA source edit history, feature-level changes, source-to-code methodology and confirmation of whether any geometry was changed after the March 2021 release.

## Decision boundary

This review:
- does not approve any State/LGA identity mapping;
- does not declare GRID3, OCHA or OSGOF legally authoritative;
- does not modify canonical State/LGA geometry;
- does not attest the pending GRID3 dataset;
- does not activate service zones or alter production;
- does not certify legal boundaries or service coverage.

The existing controlled mapping, attestation and service-zone activation gates remain mandatory.

## Public source references

- GRID3 Nigeria catalogue: https://grid3.org/geospatial-data-nigeria
- GRID3 operational LGA ArcGIS layer: https://services3.arcgis.com/BU6Aadhn6tbBEdyk/ArcGIS/rest/services/NGA_LGA_Boundaries_2/FeatureServer
- OCHA COD-AB Nigeria dataset: https://data.humdata.org/dataset/cod-ab-nga
- OCHA COD-AB review guidance: https://humanitarian.atlassian.net/wiki/spaces/imtoolbox/pages/2557378679/
- UN Geospatial Nigeria administrative units catalogue: https://www.un.org/geospatial/en/data/nga
- OSGOF / Office of the Secretary to the Government of the Federation circular, 24 January 2024: https://www.osgf.gov.ng/wp-content/uploads/2024/02/COLLABORATION-WITH-NATIONAL-POPULATION-COMMISSION-ON-GEO-SPATIAL-REPOSITORY-ELECTRONIC-PORTAL-IMPLEMENTATION.pdf
- PR #367 human-review package: https://github.com/Olexxee/Logistic-Hub/pull/367


## Additional official-catalogue checks (30 November 2026)

### UN Geospatial catalogue record

The UN Geospatial Nigeria country page currently identifies the Office of the Surveyor General of the Federation / Federal Surveys of Nigeria as the national geospatial information authority. Its administrative-units polygon entry is marked **Validated** and reports temporal validity from 1 January 2000 through a last update of 8 August 2024. The catalogue advertises CSV, Excel, GeoJSON, Shapefile, REST API and map-viewer access.

This is a material lead, not a geometry we have independently inspected. The country page returned HTTP 403 when opened through the available retrieval path, so the underlying dataset, metadata, download URL, feature count, hash, lineage and legal basis were not obtained or verified in this review. Do not treat the word “Validated” as a substitute for the validation standard, named validating authority, or feature-level lineage. Request the actual release and its supporting metadata from OSGOF / the UN Geospatial contact.

### OSGOF institutional mandate versus dataset authority

OSGOF's published institutional introduction describes it as the national apex authority in surveying and mapping and lists responsibilities that include defining internal boundaries and serving as a national repository of geospatial data and metadata. This supports treating OSGOF as a primary source owner to contact. It does **not** establish that any particular OSGOF-branded or OSGOF-contributed file is the current legally controlling LGA boundary layer.

The 24 January 2024 SGF circular directs Federal MDAs to liaise with NPC and use the National Geospatial Repository as baseline data for mapping. The circular is a government policy direction to the named MDA class; Logistic Hub is not thereby established as an MDA or made directly subject to that instruction. For this project, the circular is strong provenance evidence that the repository should be requested and assessed before we select a baseline—not a legal shortcut that lets us skip source validation.

### Access outcome and current blocker

No publicly retrievable, feature-level National Geospatial Repository export with its metadata and lineage was obtained in this pass. The public UN catalogue record points to an OSGOF-owned validated administrative polygon dataset, but the download could not be independently retrieved. The OSGOF circular identifies NPC as the collaboration channel and OSGOF as a relevant MDA; OSGOF's published mandate makes it the appropriate technical authority to approach.

**Required next evidence package:** (1) actual 37-State/774-LGA repository export; (2) dataset identifier, version, publication and effective dates; (3) source agency and survey/legal basis; (4) per-feature stable IDs and code/name dictionary; (5) change log and validation method; (6) CRS, positional accuracy and topology specification; (7) explicit statement of whether OCHA COD-AB or GRID3 geometries were reused, transformed or replaced. Until received, National Geospatial Repository lineage remains **unverified / access pending**.
