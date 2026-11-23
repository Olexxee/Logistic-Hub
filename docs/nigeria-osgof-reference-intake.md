# OSGOF reference-data intake

This intake tool preserves an acquired OSGOF reference file byte-for-byte and creates a SHA-256 acquisition manifest. It does not download data, infer a download URL, parse or repair geometry, establish legal authority, or approve any crosswalk decision.

## Usage

First obtain the original dataset from an official OSGOF/UN Geospatial/NPC route. Save the publisher's source metadata as JSON, then run:

    npm run test:nigeria-osgof-reference-intake
    npm run db:attest:nigeria-osgof -- --file=path/to/original-file.zip --metadata=path/to/source-metadata.json

Optional output directory:

    npm run db:attest:nigeria-osgof -- --file=path/to/original-file.zip --metadata=path/to/source-metadata.json --output=data/reference/nigeria/osgof/acquisition-2026-11

Required metadata fields:

- datasetTitle, publisher, sourceUrl (HTTPS), sourceVersion, acquiredAt (ISO timestamp)
- temporalValidity.start and temporalValidity.end
- mediaType, crs, featureLevels, featureCounts
- license, attribution, lineageDescription
- lineageAssessment: INDEPENDENT, SHARED_LINEAGE, or UNKNOWN

If lineageAssessment is INDEPENDENT, lineageEvidenceUrl is mandatory. This is a declaration to be reviewed, not automatic proof of independence.

The tool stores the original file under a SHA-256-derived filename and writes acquisition-manifest.json. The manifest records the exact original byte hash, file length, source metadata, lineage declaration and explicit review/safety flags. Existing manifests are not overwritten; use a separate output directory for a distinct acquisition.

## Interpretation

A matching SHA-256 proves that the retained bytes match the bytes hashed at intake. It does not prove who published them, whether the source is independent of OCHA COD-AB, whether the data represents an approved delimitation, or whether a polygon is correct.

After acquisition, a separate review must inspect archive contents, publisher lineage, feature IDs, administrative levels, CRS/datum, topology and geometry against GRID3/OCHA. Do not attach GEOMETRY evidence or change State decisions until that review is complete. All 37 State decisions remain pending; LGA adjudication remains gated.
