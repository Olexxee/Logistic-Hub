# Nigeria State boundary evidence acquisition

## Status

**Outcome: ACQUISITION_BLOCKED_PENDING_PUBLISHER_ACCESS**

This is a source-discovery and acquisition record only. No OSGOF geometry file has been acquired, no file hash has been pinned, and no State decision is changed. The UN Geospatial Nigeria catalogue identifies a validated OSGOF administrative-units polygon dataset with temporal validity from 2000-01-01 through 2024-08-08, but the public catalogue result available during this review exposes format labels (CSV, Excel, GeoJSON, Shapefile, REST API, Map Viewer), not a resolvable asset URL, service endpoint, item identifier, or downloadable file. The catalogue page itself returned HTTP 403 when opened through the available research interface. Do not infer or fabricate a download URL.

## Candidate OSGOF reference

- Catalogue: https://www.un.org/geospatial/en/data/nga
- National Geospatial Information Authority: Office of the Surveyor General of the Federation (OSGOF).
- Dataset: Administrative units (Polygon); catalogue status: Validated.
- Catalogue temporal validity: 2000-01-01 to 2024-08-08.
- Formats advertised: CSV, Excel, GeoJSON, Shapefile, REST API, Map Viewer.
- Acquisition state: not acquired; no bytes or SHA-256 available.
- Independence state: **not established**. Existing OCHA COD-AB metadata attributes source lineage to OSGOF, eHealth Africa and the UN Cartographic Section. An OSGOF-labelled copy of that same lineage would be a new capture, not independent corroboration.

The SALB Nigeria page currently reports no geospatial datasets available: https://salb.un.org/ar/node/447. This does not invalidate the UN Geospatial catalogue entry; it means SALB is not presently an alternative downloadable route.

OSGOF's published introduction describes it as a national repository for geospatial data and metadata and lists defining internal boundaries among its functions: https://osgof.gov.ng/introduction/. A 2024 OSGOF/NPC notice describes a National Geospatial Repository Database containing national, State, LGA and Ward boundary data and directs MDAs to liaise with NPC for geospatial needs: https://www.osgf.gov.ng/wp-content/uploads/2024/02/COLLABORATION-WITH-NATIONAL-POPULATION-COMMISSION-ON-GEO-SPATIAL-REPOSITORY-ELECTRONIC-PORTAL-IMPLEMENTATION.pdf. These are evidence of repository existence and access route, not evidence that the specific OSGOF boundary file is publicly downloadable.

## Boundary-record discovery for the initial five-State review batch

The five States are a geometry-diagnostic priority order, not a finding that their boundaries are wrong. For each State, inspect the actual differing polygon segments first, then request the corresponding boundary instruments and survey records. Do not assume that a State-wide IoU score identifies a particular disputed edge.

### Publicly discoverable leads

1. **Kebbi / Zamfara** — OSGOF's published introduction records a technical meeting of officials on the Kebbi/Zamfara interstate boundary to review a delineation exercise, preparatory to fieldwork, on 21–22 March 2016: https://osgof.gov.ng/introduction/. This is a specific archival lead, not the meeting minutes, approved alignment, survey plan, or final demarcation record.
2. **Kebbi / Niger** — A 20 April 2024 report describes an NBC joint meeting on the Kebbi/Niger interstate boundary and says prior NBC attempts occurred in 2004 and 2008: https://guardian.ng/news/fg-meets-niger-kebbi-to-douse-tension-over-boundary-dispute/. This is a secondary report of a live boundary issue, not an authoritative delimitation instrument.
3. **Adamawa / Gombe** — The 2022 Appropriation Bill's capital-expenditure details include a project titled “Resolution and Definition of North East Interstate Boundaries” listing Adamawa/Gombe, Bauchi/Yobe and Bauchi/Gombe: https://placng.org/i/wp-content/uploads/2021/10/Details-of-the-2022-Appropriation-Bill.pdf. This establishes a government programme lead, not completion or the adopted boundary line.
4. **Sokoto and the remaining Zamfara/Gombe edges** — No State-specific primary delimitation instrument, approved survey plan, or field demarcation record was located in the public sources reviewed for this acquisition note. Determine the exact relevant edges from the polygon-difference maps and request records for those segments rather than guessing.

### Institutional record routes

- NBC Department of Internal Boundaries: https://boundarycommission.gov.ng/department-of-internal-boundaries/ — describes searches for delimitation records, joint field investigations, physical boundary testing, tracing and provisional demarcation.
- NBC Research and Policy Analysis Department: https://www.boundarycommission.gov.ng/department-of-research-and-policy-analysis/ — describes archival search and retrieval of documents and colonial records on boundaries.
- OSGOF Internal Boundaries Department: https://osgof.gov.ng/internal-boundaries/ — describes interstate boundary delineation/demarcation, maintenance of boundary vistas and liaison with NBC.
- NBC contact route: info@boundarycommission.gov.ng and enquiry@boundarycommission.gov.ng (published on https://boundarycommission.gov.ng/about-us/our-mandate/).
- OSGOF contact route listed by UN Geospatial: Sgof@osgof.gov.ng (https://www.un.org/geospatial/en/data/nga).

Request, for each identified material segment: the applicable delimitation instrument or legal notice; approved survey/demarcation plan and coordinates; joint field-team report; meeting resolutions and approval status; pillar/beacon schedule and status; State Boundary Committee records; and any subsequent amendment, court decision or formal superseding instrument. Ask the custodian to identify the authoritative version and its date, datum/CRS, scale, coordinate reference, custodian, and reuse terms.

## Acquisition acceptance protocol

Do not add a dataset to the crosswalk evidence register until all of the following are captured:

1. Exact download/service URL and the issuing custodian or official catalogue item ID.
2. Original unmodified bytes, filename, media type, byte size and acquisition timestamp (UTC).
3. SHA-256 of the exact acquired file; do not hash only a re-serialized GeoJSON representation.
4. Publisher metadata, dataset title/version, temporal validity, publication/update date, CRS/datum, feature levels and feature counts.
5. Licence/reuse terms and required attribution.
6. Source lineage statement, including whether it reuses OCHA COD-AB, eHealth Africa, GRID3, UNCS, or another source.
7. A reproducible extraction/normalization record if the downloaded container contains multiple layers.
8. A separate geometry comparison against the existing captured GRID3 and OCHA features using the established equal-area method, while preserving source-native geometries and IDs.

A matching OSGOF attribution string alone is not sufficient to establish independence. If the OSGOF source is a derivative of the existing OCHA layer, record the lineage relationship and treat it as a provenance/temporal snapshot, not an independent vote.

## Safety and next gate

- Keep all 37 State decisions pending.
- Do not attach a source as GEOMETRY evidence until its actual geometry and lineage are inspected.
- Do not use a publisher's administrative polygon as a substitute for the legal delimitation record.
- Do not approve, reject, mark unresolved, or persist any crosswalk mapping from this discovery work.
- Do not begin LGA adjudication until State-level evidence review has been completed and human decisions have been recorded with reviewer identity, timestamp, source evidence and rationale.

**Next gate:** obtain the UN Geospatial catalogue's underlying OSGOF item/service URL or request the dataset from OSGOF/NPC; separately request the identified NBC/OSGOF primary records for the five-State review batch. Only after receipt should the acquisition manifest, hash pins and polygon diagnostics be generated.
