# GRID3 Nigeria boundary acquisition integrity

## Source snapshot semantics

The GRID3 attribution references the December 2020 Nigeria operational State and LGA boundary release. The ArcGIS FeatureServer endpoints used by this repository are live services and can expose later edits. A download from those endpoints must therefore be described as a **live ArcGIS layer capture at its retrieval time**, not as an exact frozen December 2020 export.

The downloader fails closed unless each layer exposes `editingInfo.lastEditDate`. For each layer it:

1. Captures layer metadata and a digest before retrieval.
2. Captures and normalizes the complete ObjectID inventory.
3. Retrieves features in explicit ObjectID batches.
4. Verifies that every requested ObjectID appears exactly once in the GeoJSON response.
5. Re-queries the complete ObjectID inventory and compares it with the original.
6. Re-fetches layer metadata and rejects the acquisition if the metadata digest changed.
7. Stores the metadata, source ObjectID inventory and its digest, acquisition query, retrieval timestamp, and output file SHA-256 in `manifest.json`.

The snapshot checks detect ordinary edits exposed through ArcGIS metadata and inventory changes during acquisition. They do not provide a transactional snapshot guarantee from the remote service; an edit that is not reflected by the service metadata or ObjectID inventory cannot be ruled out. Preserve the manifest and downloaded files together as one immutable source capture.

## Commands

```bash
npm run db:download:nigeria-boundaries
npm run test:nigeria-boundary-download
```

The downloader writes only local reference files. It does not import boundary records, create crosswalk mappings, approve identity mappings, attest a dataset, modify canonical geography, or alter operational ServiceZones.

## Attribution and use

Retain the GRID3 attribution and CC BY 4.0 licence terms supplied by the source. Geometry is for administrative reference and reconciliation only; it is not a gazetted legal boundary or a service-zone definition.
