# Nigeria priority State boundary discrepancy localization

This diagnostic extends the three-source polygon comparison with geographically identifiable review candidates for Adamawa, Gombe, Kebbi, Sokoto and Zamfara.

## Run

\`\`\`powershell
npm run test:nigeria-polygon-boundary-localization
npm run db:localize:nigeria-priority-state-boundaries
\`\`\`

Optional arguments use \`--name=value\`:

- \`--threshold=1000\`: above-threshold review distance in metres.
- \`--grid3=path\`, \`--ocha=path\`, \`--osgof=path\`: source GeoJSON overrides.
- \`--output=path\`: output report path.

Default output: \`data/reference/nigeria/nigeria-priority-state-boundary-localization.json\`.

## Method

- State identity is matched using normalized source labels, including the two already verified OSGOF State-label variants.
- OSGOF State outlines are reconstructed from LGA polygons by exact reversed/shared edge cancellation after 1 mm projected-endpoint quantization.
- Source boundary samples are spaced at no more than 250 metres.
- Each source sample is measured against continuous target boundary segments using point-to-segment distance in EPSG:6933; this avoids the earlier nearest-target-sample approximation.
- Consecutive above-threshold samples are grouped across the same source edge and directly adjacent source-ring edges only when feature identity, ring identity, segment order and shared endpoints agree. Disconnected sections remain separate.
- Each section records all observed source and target feature/ring/segment provenance, feature identifiers, sample count, approximate length, maximum deviation and endpoint coordinates. The legacy singular source identifier fields remain convenience fields; the provenance arrays are the auditable references.
- Unmatched OSGOF edges are flagged as *possible internal edges* when their midpoint falls inside another LGA polygon or sampled points along the edge lie within 1 metre of another LGA boundary segment. The latter catches some shared borders that remain unmatched because neighbouring polygons use different vertex segmentation. This is still a heuristic, not a full polygon overlay or proof of internal-edge status.

## Interpretation limits

- Candidate sections are not legal boundary segments or adjudication evidence by themselves.
- Section lengths are sums of actual source-edge sample intervals, not exact legal boundary lengths. A section is a computational review grouping, not a legal boundary segment.
- OSGOF internal-edge classification combines midpoint-in-polygon checks with three-point proximity checks against other LGA boundary segments. It can still miss short or partial overlaps between the sample points, and is not a full polygon overlay.
- GRID3/OCHA lineage independence is not established. OSGOF lineage independence is also unverified.
- Geometric agreement does not establish source independence, legal authority or boundary correctness.
- No State or LGA decisions, mappings, canonical geography, ServiceZones or database records are modified.

The report intentionally remains \`DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW\`.
