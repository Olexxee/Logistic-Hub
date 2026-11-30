import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { buildNigeriaLgaSpatialOverlay } from "../src/modules/geography/nigeria-lga-spatial-overlay.js";

const root = process.cwd();
const outputDir = resolve(process.argv.find(arg => arg.startsWith("--output-dir="))?.slice(13) ?? "/tmp/nigeria-lga-human-review-package");
const paths = {
  grid3Manifest: "data/reference/nigeria/manifest.json",
  grid3Lgas: "data/reference/nigeria/grid3-nigeria-lgas.geojson",
  ochaManifest: "data/reference/nigeria/ocha-cod-ab/manifest.json",
  ochaLgas: "data/reference/nigeria/ocha-cod-ab/ocha-nigeria-lgas.geojson",
  grid3States: "data/reference/nigeria/grid3-nigeria-states.geojson",
  ochaStates: "data/reference/nigeria/ocha-cod-ab/ocha-nigeria-states.geojson",
  osgofLgas: "data/reference/nigeria/osgof/osgof-reference-a67a3add567c5ee1ee7bc8411992b385c589d2c1d0294fe3487d8bb1bccecbe0.geojson",
};
const read = async path => JSON.parse(await readFile(resolve(root, path), "utf8"));
const sha = async path => createHash("sha256").update(await readFile(resolve(root, path))).digest("hex");
const csvCell = value => {
  const text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
};
const csv = (headers, rows) => [
  headers.join(","),
  ...rows.map(row => headers.map(header => csvCell(row[header])).join(",")),
].join("\n") + "\n";

const [gridManifest, grid3, ochaManifest, ocha, grid3States, ochaStates, osgof] = await Promise.all([
  read(paths.grid3Manifest), read(paths.grid3Lgas), read(paths.ochaManifest), read(paths.ochaLgas),
  read(paths.grid3States), read(paths.ochaStates), read(paths.osgofLgas),
]);
const hashes = {
  grid3Manifest: await sha(paths.grid3Manifest),
  grid3Lgas: await sha(paths.grid3Lgas),
  ochaManifest: await sha(paths.ochaManifest),
  ochaLgas: await sha(paths.ochaLgas),
  grid3States: await sha(paths.grid3States),
  ochaStates: await sha(paths.ochaStates),
  osgofLgas: await sha(paths.osgofLgas),
};
const osgofFilenameHash = paths.osgofLgas.match(/osgof-reference-([a-f0-9]{64})\.geojson$/)?.[1];
if (!osgofFilenameHash || osgofFilenameHash !== hashes.osgofLgas) {
  throw new Error("OSGOF reference filename/hash mismatch: expected=" + osgofFilenameHash + " actual=" + hashes.osgofLgas);
}
const expected = {
  grid3Lgas: gridManifest.files?.lgas?.sha256,
  ochaLgas: ochaManifest.files?.lgas?.sha256,
  grid3States: gridManifest.files?.states?.sha256,
  ochaStates: ochaManifest.files?.states?.sha256,
};
for (const key of Object.keys(expected)) {
  if (!expected[key] || expected[key] !== hashes[key]) {
    throw new Error(key + " SHA-256 mismatch: manifest=" + expected[key] + " actual=" + hashes[key]);
  }
}

if (grid3States?.type !== "FeatureCollection" || grid3States.features.length !== 37 ||
    ochaStates?.type !== "FeatureCollection" || ochaStates.features.length !== 37 ||
    osgof?.type !== "FeatureCollection" || osgof.features.length !== 774) {
  throw new Error("Expected 37 State polygons from GRID3/OCHA and 774 OSGOF LGA reference features.");
}
const report = buildNigeriaLgaSpatialOverlay({ grid3, ocha });
const reciprocalKeys = new Set(report.reciprocalDifferentNamePairs.map(row => row.grid3_lgacode + "|" + row.ocha_pcode));
const exactByGrid = new Map(report.exactNamePairRows.map(row => [row.grid3_lgacode, row]));
const exactByOcha = new Map(report.exactNamePairRows.map(row => [row.ocha_pcode, row]));
const bestByGrid = new Map(report.highestOverlapCandidateRows.map(row => [row.grid3_lgacode, row]));
const bestByOcha = new Map(report.highestOverlapCandidateRowsOcha.map(row => [row.ocha_pcode, row]));

function priority(best, exact, reciprocal) {
  if (reciprocal) return "P0_RECIPROCAL_DIFFERENT_NAME_LEAD";
  if (!best || best.noPositiveAreaIntersection) return "P0_NO_POSITIVE_AREA_INTERSECTION";
  if (exact && exact.iou < 0.5) return "P1_LOW_IOU_EXACT_NAME";
  if (exact && exact.iou < 0.9) return "P2_MODERATE_IOU_EXACT_NAME";
  if (!exact) return "P1_NO_UNIQUE_EXACT_NAME";
  if (best.grid3_lga && best.ocha_lga && best.grid3_lga.normalize("NFKC").trim().toLocaleLowerCase("en") !== best.ocha_lga.normalize("NFKC").trim().toLocaleLowerCase("en")) {
    return "P1_BEST_OVERLAP_DIFFERENT_NAME";
  }
  return "P3_HIGH_IOU_EXACT_NAME";
}
function reviewRecord(source, feature, best, exact, reciprocal) {
  const p = feature.properties ?? {};
  const code = source === "GRID3" ? String(p.lgacode) : String(p.adm2_pcode);
  const name = source === "GRID3" ? String(p.lganame) : String(p.adm2_name ?? p.adm2_en);
  const state = source === "GRID3" ? String(p.statename) : String(p.adm1_name ?? p.adm1_en);
  return {
    source, sourceCode: code, sourceName: name, state,
    exactNameCounterpartCode: source === "GRID3" ? exact?.ocha_pcode ?? "" : exact?.grid3_lgacode ?? "",
    exactNameCounterpart: source === "GRID3" ? exact?.ocha_lga ?? "" : exact?.grid3_lga ?? "",
    exactNameIoU: exact?.iou ?? null,
    exactNameSourceCoverage: source === "GRID3" ? exact?.grid3AreaCoveredByOcha ?? null : exact?.ochaAreaCoveredByGrid3 ?? null,
    bestCandidateCode: source === "GRID3" ? best?.ocha_pcode ?? "" : best?.grid3_lgacode ?? "",
    bestCandidateName: source === "GRID3" ? best?.ocha_lga ?? "" : best?.grid3_lga ?? "",
    bestCandidateIoU: best?.iou ?? null,
    bestCandidateSourceCoverage: source === "GRID3" ? best?.grid3AreaCoveredByOcha ?? null : best?.ochaAreaCoveredByGrid3 ?? null,
    reciprocalDifferentNameLead: reciprocal,
    reviewPriority: priority(best, exact, reciprocal),
    reviewerDecision: "",
    evidenceReference: "",
    reviewer: "",
    reviewedAt: "",
    rationale: "",
  };
}
function makeLayer(source, collection, bestMap, exactMap) {
  return {
    type: "FeatureCollection",
    name: source.toLowerCase() + "-lga-human-review",
    features: collection.features.map(feature => {
      const p = feature.properties ?? {};
      const code = String(source === "GRID3" ? p.lgacode : p.adm2_pcode);
      const best = bestMap.get(code) ?? null;
      const exact = exactMap.get(code) ?? null;
      const reciprocal = Boolean(best?.ocha_pcode && reciprocalKeys.has(best.grid3_lgacode + "|" + best.ocha_pcode));
      const review = reviewRecord(source, feature, best, exact, reciprocal);
      return {
        type: "Feature",
        id: feature.id ?? code,
        geometry: feature.geometry,
        properties: { ...p, _humanReview: review },
      };
    }),
  };
}

const gridLayer = makeLayer("GRID3", grid3, bestByGrid, exactByGrid);
const ochaLayer = makeLayer("OCHA", ocha, bestByOcha, exactByOcha);
const registerRows = [
  ...grid3.features.map(feature => {
    const p = feature.properties;
    const code = String(p.lgacode);
    const best = bestByGrid.get(code) ?? null;
    const exact = exactByGrid.get(code) ?? null;
    const reciprocal = Boolean(best?.ocha_pcode && reciprocalKeys.has(best.grid3_lgacode + "|" + best.ocha_pcode));
    return reviewRecord("GRID3", feature, best, exact, reciprocal);
  }),
  ...ocha.features.map(feature => {
    const p = feature.properties;
    const code = String(p.adm2_pcode);
    const best = bestByOcha.get(code) ?? null;
    const exact = exactByOcha.get(code) ?? null;
    const reciprocal = Boolean(best?.grid3_lgacode && reciprocalKeys.has(best.grid3_lgacode + "|" + best.ocha_pcode));
    return reviewRecord("OCHA", feature, best, exact, reciprocal);
  }),
];
const pairHeaders = [
  "grid3_state","grid3_lga","grid3_lgacode","ocha_state","ocha_lga","ocha_pcode",
  "intersectionAreaKm2","grid3AreaKm2","ochaAreaKm2","iou",
  "grid3AreaCoveredByOcha","ochaAreaCoveredByGrid3",
];
const pairRows = [...report.positiveAreaCandidateRows].sort((a,b) =>
  a.grid3_state.localeCompare(b.grid3_state) ||
  a.grid3_lgacode.localeCompare(b.grid3_lgacode) ||
  a.ocha_pcode.localeCompare(b.ocha_pcode)
);
const registerHeaders = Object.keys(registerRows[0]);
function stateLayer(source, collection) {
  return {
    type: "FeatureCollection",
    name: source.toLowerCase() + "-state-human-review",
    features: collection.features.map(feature => {
      const p = feature.properties ?? {};
      const code = String(source === "GRID3" ? p.statecode : p.adm1_pcode ?? "");
      const name = String(source === "GRID3" ? p.statename : p.adm1_name ?? p.adm1_en ?? "");
      return {
        type: "Feature",
        id: feature.id ?? code,
        geometry: feature.geometry,
        properties: {
          ...p,
          _humanReview: {
            source,
            sourceCode: code,
            sourceName: name,
            reviewPriority: "PENDING_THREE_SOURCE_STATE_GEOMETRY_AND_LINEAGE_REVIEW",
          },
        },
      };
    }),
  };
}
const grid3StateLayer = stateLayer("GRID3", grid3States);
const ochaStateLayer = stateLayer("OCHA", ochaStates);
const osgofLayer = {
  type: "FeatureCollection",
  name: "osgof-lga-reference-lineage-unverified",
  features: osgof.features.map(feature => ({
    type: "Feature",
    id: feature.id ?? feature.properties?.adm2_pcode ?? feature.properties?.fid,
    geometry: feature.geometry,
    properties: {
      ...(feature.properties ?? {}),
      _humanReview: {
        source: "OSGOF_REFERENCE",
        reviewPriority: "REFERENCE_ONLY_LINEAGE_UNVERIFIED",
        caveat: "Do not treat as independent corroboration until source lineage and acquisition provenance are established.",
      },
    },
  })),
};
const normalizeState = value => {
  const key = String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("en").replace(/[^a-z]/g, "");
  return ["fct", "federalcapitalterritory", "abuja"].includes(key) ? "fct" : key;
};
const ochaStatesByName = new Map(ochaStates.features.map(feature => {
  const p = feature.properties ?? {};
  return [normalizeState(p.adm1_name ?? p.adm1_en), feature];
}));
const stateReviewRows = grid3States.features.map(feature => {
  const p = feature.properties ?? {};
  const name = String(p.statename ?? "");
  const counterpart = ochaStatesByName.get(normalizeState(name));
  const op = counterpart?.properties ?? {};
  return {
    grid3State: name,
    grid3StateCode: String(p.statecode ?? ""),
    ochaState: String(op.adm1_name ?? op.adm1_en ?? ""),
    ochaStateCode: String(op.adm1_pcode ?? ""),
    matchBasis: counterpart ? "NORMALIZED_STATE_NAME_CANDIDATE_ONLY" : "NO_NORMALIZED_NAME_CANDIDATE",
    reviewerDecision: "",
    evidenceReference: "",
    reviewer: "",
    reviewedAt: "",
    rationale: "",
  };
});
const summary = {
  reportType: "NIGERIA_ADMIN_BOUNDARY_GEOMETRY_HUMAN_REVIEW_PACKAGE",
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  outcome: "DIAGNOSTIC_ONLY_PENDING_HUMAN_REVIEW",
  sourceHashes: hashes,
  sourceCounts: { grid3Lgas: grid3.features.length, ochaLgas: ocha.features.length, grid3States: grid3States.features.length, ochaStates: ochaStates.features.length, osgofLgas: osgof.features.length },
  auditCounts: report.counts,
  exportedCounts: {
    grid3ReviewFeatures: gridLayer.features.length,
    grid3StateReviewFeatures: grid3StateLayer.features.length,
    ochaStateReviewFeatures: ochaStateLayer.features.length,
    osgofReferenceFeatures: osgofLayer.features.length,
    ochaReviewFeatures: ochaLayer.features.length,
    positiveAreaCandidatePairs: pairRows.length,
    featureReviewRegisterRows: registerRows.length,
    stateReviewRegisterRows: stateReviewRows.length,
  },
  outputs: [
    "grid3-lga-review.geojson",
    "grid3-state-review.geojson",
    "ocha-state-review.geojson",
    "osgof-lga-reference-review.geojson",
    "state-boundary-proximity-diagnostics.json",
    "ocha-lga-review.geojson",
    "positive-area-overlap-candidates.csv",
    "feature-review-register.csv",
    "state-review-register.csv",
    "review-manifest.json",
    "README.md",
  ],
  decisionBoundary: {
    mappingApprovalsPerformed: false,
    canonicalGeographyChanged: false,
    datasetAttested: false,
    serviceZonesChanged: false,
    productionDatabaseTouched: false,
    legalBoundaryCertification: false,
  },
  limitations: [
    "Overlap and IoU are screening metrics, not identity proof or legal boundary validation.",
    "A reciprocal different-name match is a research lead, not an approved name/code swap.",
    "Exact normalized name matching does not establish administrative identity.",
    "The OCHA historical acquisition manifest is absent from the pinned repository snapshot.",
    "GRID3 service data-edit metadata does not identify which features changed.",
    "OSGOF reference geometry is included for visual comparison only; its source independence and historical acquisition lineage are unverified.",
    "Review decisions require independent source evidence and named human reviewers.",
  ],
};
const readme = `# Nigeria administrative boundary geometry — human review package

This package is a GIS review aid, not an approved administrative crosswalk.

## Load in QGIS or ArcGIS

1. Load \`grid3-state-review.geojson\` and \`ocha-state-review.geojson\` to inspect all 37 State outlines from both sources. The three-source proximity report compares these with an OSGOF outline reconstructed from LGA polygons; that outline is not authoritative.
2. Load \`osgof-lga-reference-review.geojson\` as a third LGA reference layer only. Its lineage is unverified and it must not be treated as independent corroboration.
3. Load \`grid3-lga-review.geojson\` and \`ocha-lga-review.geojson\` as separate polygon layers.
4. Use distinct outline styles and no opaque fill so coincident and diverging edges remain visible.
5. Filter or symbolize LGA layers by \`_humanReview.reviewPriority\`.
6. Use \`positive-area-overlap-candidates.csv\` to inspect all positive-area GRID3–OCHA LGA intersections and directional coverage.
7. Use \`feature-review-register.csv\` as the LGA review log and \`state-review-register.csv\` as the State-name candidate log. Record decisions only after consulting source evidence.
8. Inspect \`state-boundary-proximity-diagnostics.json\` for the 37 State three-source sampled-boundary comparisons.

## Review priority

- \`P0_RECIPROCAL_DIFFERENT_NAME_LEAD\`: reciprocal best-overlap with different labels; investigate source IDs and lineage first.
- \`P0_NO_POSITIVE_AREA_INTERSECTION\`: no positive-area candidate; inspect source coverage, parent names and geometry validity.
- \`P1_LOW_IOU_EXACT_NAME\`: unique normalized same-name pair with IoU below 0.50.
- \`P1_NO_UNIQUE_EXACT_NAME\`: no unique normalized same-name counterpart.
- \`P1_BEST_OVERLAP_DIFFERENT_NAME\`: best-overlap label differs from the source feature label.
- \`P2_MODERATE_IOU_EXACT_NAME\`: same-name IoU from 0.50 to below 0.90.
- \`P3_HIGH_IOU_EXACT_NAME\`: same-name IoU at least 0.90; still not automatic approval.

## Required reviewer evidence

For each proposed decision, record the source-side feature ID/code, source owner confirmation, source version/validity, retrieval date, immutable source hash, relevant official gazette/legal instrument where applicable, and a rationale. A second reviewer should independently verify high-impact or disputed cases.

Do not select the highest-IoU source automatically. Do not infer a swap from reciprocal overlap. Do not edit canonical mapping records from this package. All decisions remain pending until entered through the controlled adjudication and attestation workflow.

The GeoJSON geometries are the original pinned source geometries; they are not merged, snapped, repaired, or rewritten by this exporter.
`;
await mkdir(outputDir, { recursive: true });
await Promise.all([
  writeFile(resolve(outputDir, "grid3-lga-review.geojson"), JSON.stringify(gridLayer)),
  writeFile(resolve(outputDir, "grid3-state-review.geojson"), JSON.stringify(grid3StateLayer)),
  writeFile(resolve(outputDir, "ocha-state-review.geojson"), JSON.stringify(ochaStateLayer)),
  writeFile(resolve(outputDir, "osgof-lga-reference-review.geojson"), JSON.stringify(osgofLayer)),
  writeFile(resolve(outputDir, "ocha-lga-review.geojson"), JSON.stringify(ochaLayer)),
  writeFile(resolve(outputDir, "positive-area-overlap-candidates.csv"), csv(pairHeaders, pairRows)),
  writeFile(resolve(outputDir, "feature-review-register.csv"), csv(registerHeaders, registerRows)),
  writeFile(resolve(outputDir, "state-review-register.csv"), csv(Object.keys(stateReviewRows[0]), stateReviewRows)),
  writeFile(resolve(outputDir, "review-manifest.json"), JSON.stringify(summary, null, 2) + "\n"),
  writeFile(resolve(outputDir, "README.md"), readme),
]);
console.log(JSON.stringify({ outputDir, outcome: summary.outcome, exportedCounts: summary.exportedCounts, sourceHashes: hashes, decisionBoundary: summary.decisionBoundary }, null, 2));
