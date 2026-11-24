# Nigeria priority State boundary discrepancy localization

This diagnostic extends the three-source polygon comparison with geographically identifiable review candidates for Adamawa, Gombe, Kebbi, Sokoto and Zamfara.

## Run

\`\`\`powershell
npm run test:nigeria-polygon-boundary-localization
npm run db:localize:nigeria-priority-state-boundaries
npm run db:localize:nigeria-priority-state-boundaries -- --states=all --summary-only
\`\`\`

Optional arguments use \`--name=value\`:

- \`--threshold=1000\`: above-threshold review distance in metres.
- \`--grid3=path\`, \`--ocha=path\`, \`--osgof=path\`: source GeoJSON overrides.
- \`--output=path\`: output report path.\n- `--states=all`: process all 37 States; a comma-separated list selects a specific batch.\n- `--summary-only`: emit the compact summary without per-section provenance arrays or the full external-boundary candidate list.

Default five-State output: \`data/reference/nigeria/nigeria-priority-state-boundary-localization.json\`. The all-State compact command writes `data/reference/nigeria/nigeria-all-state-boundary-localization-summary.json` by default.

## Method

- State identity is matched using normalized source labels, including the two already verified OSGOF State-label variants.
- OSGOF State outlines are reconstructed from LGA polygons by exact reversed/shared edge cancellation after 1 mm projected-endpoint quantization.
- Source boundary samples are spaced at no more than 250 metres.
- Each source sample is measured against continuous target boundary segments using point-to-segment distance in EPSG:6933; this avoids the earlier nearest-target-sample approximation.
- Consecutive above-threshold samples are grouped across the same source edge and directly adjacent source-ring edges only when feature identity, ring identity, segment order and shared endpoints agree. Disconnected sections remain separate.
- Each section records all observed source and target feature/ring/segment provenance, feature identifiers, sample count, approximate length, maximum deviation and endpoint coordinates. The legacy singular source identifier fields remain convenience fields; the provenance arrays are the auditable references.
- Unmatched OSGOF edges are flagged as *possible internal edges* when their midpoint falls strictly inside another LGA polygon or when another LGA boundary segment has more than 0.5 metres of collinear overlap with the unmatched edge and no more than 0.05 metres of lateral offset. The overlap test is performed in the projected metric coordinate system and accepts reversed segment direction and different vertex segmentation. Shared-endpoint-only contacts are recorded separately and do not trigger the warning. These thresholds are computational screening parameters, not legal tolerances; this remains a heuristic, not a full polygon overlay or proof of internal-edge status.


## Wider 37-State screening

The checked-in three-source diagnostic contains all 37 State comparisons. Its 250 m sampled symmetric boundary-distance metric identifies additional high-discrepancy States outside the original five-State review queue:

| State | Largest sampled symmetric boundary distance | Pair |
|---|---:|---|
| Delta | 34.0 km | OCHA–OSGOF |
| Rivers | 26.5 km | GRID3–OCHA |
| Niger | 24.2 km | GRID3–OCHA |
| Adamawa | 21.6 km | GRID3–OSGOF |
| Kebbi | 20.5 km | GRID3–OCHA |

This is a screening observation, not a State ranking or a determination that any source is wrong. The symmetric metric is computed from sampled boundary points at 250 m spacing; it is not a continuous Hausdorff calculation or polygon overlay. Delta, Rivers, Niger and Lagos must not be omitted from later geometry review merely because the initial dossier prioritized five other States. The all-State localization mode exists to expose geographically localized review candidates without generating a giant full-detail report.

## Interpretation limits

- Candidate sections are not legal boundary segments or adjudication evidence by themselves.
- Section lengths are sums of actual source-edge sample intervals, not exact legal boundary lengths. A section is a computational review grouping, not a legal boundary segment.
- OSGOF internal-edge classification combines strict midpoint-in-polygon checks with a metric collinear-overlap test. It can still miss complex polygon-topology defects and does not replace a full polygon overlay. The 0.5 m minimum overlap and 0.05 m lateral-offset limits are screening thresholds, not authoritative boundary tolerances.
- GRID3/OCHA lineage independence is not established. OSGOF lineage independence is also unverified.
- Geometric agreement does not establish source independence, legal authority or boundary correctness.
- No State or LGA decisions, mappings, canonical geography, ServiceZones or database records are modified.

The report intentionally remains \`DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW\`.
