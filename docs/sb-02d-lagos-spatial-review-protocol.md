# SB-02D Lagos residual spatial review protocol

## Status

This document defines the evidence workflow for manually reviewing the non-water WorldCover candidate patches inside the Lagos state-minus-LGA residual. It does not certify LGA coverage, identify legal boundary errors, or authorize geometry edits.

Current evidence:
- GRID3 operational administrative boundary snapshot: 37 states and 774 LGAs.
- Exact state-minus-LGA overlay: residuals in Lagos, Delta, Bayelsa and Ogun; zero detected interior overlap pairs and zero LGAs outside their parent state.
- ESA WorldCover 2021 v200 zonal analysis of four residual polygons: 2,466,791 pixel centres; 97.3793% water, herbaceous wetland or mangrove; 64,646 pixels (2.6207%) in other classified classes.
- Lagos accounts for 64,603 of those non-water pixels and 1,568 connected review-candidate features.
- The Lagos candidate features have been grouped into 50 proximity review clusters using DBSCAN over representative points in EPSG:32631, with eps=250m and min_samples=1. This is an inspection index only. DBSCAN chaining means a cluster's full extent can exceed 250m.
- coverageCertified=false remains mandatory.

## Evidence sources and their roles

### 1. National hydrographic authority

The Office of the Surveyor-General of the Federation (OSGOF) Hydrography Department states that its remit includes inland, coastal and offshore charts, hydrographic geodata, bathymetric surveys, coastal/offshore GIS and national hydrographic data infrastructure.

Reference: https://osgof.gov.ng/hydrography-surveys/

Use this as the authoritative contact for relevant official hydrographic charts and waterbody/coastal reference data. The public page describes the mandate; it does not itself provide a downloadable Lagos shoreline or LGA residual dataset. Obtain dataset title, survey date, scale/resolution, datum, licence and lineage before treating any supplied layer as evidence.

### 2. Lagos State land and survey records

The Lagos State Land Administration Portal provides access to land administration and survey-related services:
https://landonline.lagosstate.gov.ng/

A Lagos e-GIS upgrade project announcement describes UAV acquisition intended to capture/update orthophotos of the state's land mass:
https://www.axendit.com/news/4OthFZqG73LwIw6sd2j8hN

The project announcement is dated 2019 and is not proof that current orthophotos are available, complete, licensed for reuse, or suitable for administrative boundary adjudication. Request current orthophoto metadata and the official survey/boundary source through Lagos State's Surveyor-General / e-GIS channels. Do not treat a public basemap or third-party LAGIS-branded page as a legal boundary authority.

### 3. Independent southern Nigeria wetland map

Garba et al. (2023), *Wetland mapping at 10 m resolution reveals fragmentation in southern Nigeria*, produced a 10m map from 2018 Sentinel-1 and Sentinel-2 imagery and control points. The paper reports 88% overall mapping accuracy and discusses class-specific uncertainty; it is an independent ecological cross-check, not an administrative boundary source.

Paper: https://doi.org/10.1007/s11273-023-09919-2

Dataset: https://doi.org/10.5518/1314

The University of Leeds repository describes the dataset as a classified southern Nigeria wetland map and provides it under CC BY 4.0:
https://archive.researchdata.leeds.ac.uk/1254/

Because the reference imagery is from 2018, use it to identify likely wetland/water environments and compare broad patterns only. It cannot establish the 2020-era GRID3 administrative boundary, current land status, or legal LGA limits.

### 4. Current multi-date satellite imagery

Digital Earth Africa provides Sentinel-2 Level-2A surface reflectance data from 2017 to present at 10m for the 10m bands, with a nominal five-day revisit and regular updates:
- Data specification: https://docs.digitalearthafrica.org/en/latest/data_specs/Sentinel-2_Level-2A_specs.html
- Explorer: https://explorer.digitalearth.africa
- Open data access: https://registry.opendata.aws/deafrica-sentinel-2/

Use multi-date dry-season and wet-season views, not a single composite. Sentinel-2 optical data helps distinguish persistent built-up/cultivated/vegetated land from water and seasonal wetland, but cloud, mixed pixels, tidal state and 10m resolution remain limitations. Add Sentinel-1 radar where available to reduce cloud dependence and inspect seasonal inundation. These datasets are environmental evidence only.

## Required review sequence

1. Load the exact residual polygon and original non-water candidate GeoJSON together with the GRID3 LGA boundaries and state boundary. Preserve source IDs and the input SHA-256 values recorded in the exact-overlay evidence.
2. Load the 50-cluster GeoJSON as a navigation/index layer. Do not replace the 1,568 source candidate features with cluster hulls or treat cluster boundaries as observations.
3. For each cluster, inspect:
   - recent cloud-free Sentinel-2 dry-season and wet-season imagery;
   - Sentinel-1 radar time series where possible;
   - the 2018 southern Nigeria wetland reference layer;
   - authoritative hydrography/coastal charts where available;
   - current Lagos State orthophoto and official survey/boundary records if access is granted.
4. Assign each candidate feature one review status:
   - WATER_OR_TIDAL
   - WETLAND_OR_MANGROVE
   - PERSISTENT_LAND
   - BUILT_OR_RECLAIMED_LAND
   - SEASONAL_INUNDATION
   - CLASSIFICATION_OR_MIXED_PIXEL
   - UNRESOLVED
5. Record evidence per decision: source, acquisition/survey date, resolution/scale, CRS/datum, licence, imagery dates, reviewer, confidence and a short rationale. Preserve the original feature geometry and source properties.
6. Only elevate a feature to POTENTIAL_ADMINISTRATIVE_OMISSION when authoritative administrative/survey evidence supports that interpretation. A non-water pixel, building, road, reclaimed parcel or vegetation class alone is insufficient.
7. Any proposed boundary correction must be a separate reviewed proposal with source provenance, topology checks, affected canonical IDs and explicit approval. Never auto-repair or write to canonical geography or operational ServiceZones from this screening workflow.

## Review priority

Start with Lagos clusters ordered by WorldCover non-water pixel count. The first five are:
- LA-030: 29,295 pixels, 456 candidate features, dominant class grassland.
- LA-044: 6,720 pixels, 154 features, dominant class built-up.
- LA-032: 6,685 pixels, 147 features, dominant class bare/sparse vegetation.
- LA-009: 4,796 pixels, 102 features, dominant class tree cover.
- LA-028: 3,024 pixels, 139 features, dominant class built-up.

Pixel count is a triage metric, not a land-area measurement or a confidence score. Nominal 10m pixel area calculations are approximate. A high count does not imply a boundary error.

## Exit criteria

This review phase is complete only when:
- every original Lagos candidate feature has a recorded review status;
- all evidence sources and dates are traceable;
- unresolved features remain explicitly unresolved;
- any proposed administrative correction is backed by an authoritative boundary/survey source and independent review;
- no source dataset, canonical State/LGA record or operational ServiceZone is changed by the diagnostic process.

Until those criteria are met, report the LGA coverage result as **not certified**.
