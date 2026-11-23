import { validateNigeriaCrosswalkDecisionRegister } from "./nigeria-crosswalk-adjudication.js";

export const NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED = Object.freeze({
  stateCount: 37,
  auditSha256: "cfd0c7ff4795cc9e4662862d18a277ae6e27a1560ccde3fc2f59faa205f9045b",
  sourceHashes: Object.freeze({
    grid3StateManifest: "78873f2e0fbae84812b8dcbc1bbddc46d89e352ceda11c0c08096e159c71a2b4",
    grid3LgaManifest: "e7c307ce519b79d4bc50df87214ef82bb00c99e380d1abe78cef99821810d4c9",
    ochaStateRaw: "a3c7b9fc6b69a9cda02ab0f784b5da93f570181bf9b61ffdbd82780d3b2e2307",
    ochaLgaRaw: "a03a17bbc65d8d1bea09d0884c3a104d6b976f6700290596ed33c95a484d2eb9",
  }),
});

const GRID3_KEY = "GRID3_NGA_OPERATIONAL_ADMIN_BOUNDARIES";
const OCHA_KEY = "OCHA_NGA_COD_AB_V01";
const EXPECTED_INVENTORY = Object.freeze({ [GRID3_KEY]: 811, [OCHA_KEY]: 811 });
const nonBlank = value => typeof value === "string" && value.trim().length > 0;
const finite = value => typeof value === "number" && Number.isFinite(value);
const normalize = value => String(value ?? "").normalize("NFKC").trim().toLocaleLowerCase("en")
  .replace(/[’‘\`´]/g, "'").replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ");
const normalizeState = value => {
  const label = normalize(value);
  return label === "fct" || label === "federal capital territory" ? "federal capital territory" : label;
};

function validateAudit(audit, auditSha256, expectedAuditSha256) {
  if (audit?.reportType !== "GRID3_OCHA_NIGERIA_SPATIAL_RECONCILIATION_AUDIT") {
    throw new Error("Unsupported GRID3/OCHA Nigeria spatial audit.");
  }
  if (auditSha256 !== expectedAuditSha256) throw new Error("Spatial audit SHA-256 does not match the pinned review artifact.");
  const grid3 = audit.sources?.grid3 ?? {};
  const ocha = audit.sources?.ocha ?? {};
  const hashes = NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED.sourceHashes;
  if (grid3.stateManifestSha256 !== hashes.grid3StateManifest ||
      grid3.lgaManifestSha256 !== hashes.grid3LgaManifest ||
      ocha.stateRawSha256 !== hashes.ochaStateRaw || ocha.lgaRawSha256 !== hashes.ochaLgaRaw) {
    throw new Error("Spatial audit source snapshot hashes do not match the pinned GRID3/OCHA inputs.");
  }
  if (audit.method?.inputCrs !== "EPSG:4326" || audit.method?.analysisCrs !== "EPSG:6933" ||
      audit.method?.areaMethod !== "Equal-area projected planar intersections") {
    throw new Error("Spatial audit projection or area methodology does not match the reviewed protocol.");
  }
  if (audit.stateComparison?.matchedPairs !== 37 || !Array.isArray(audit.stateComparison?.rows) ||
      audit.stateComparison.rows.length !== 37) {
    throw new Error("Spatial audit must contain exactly 37 matched State comparison rows.");
  }
  if (!nonBlank(grid3.stateDataLastEditUtc) || !nonBlank(grid3.lgaDataLastEditUtc) ||
      !nonBlank(ocha.sourceBoundaryValidityDate) || !nonBlank(ocha.sourceReviewDate)) {
    throw new Error("Spatial audit source-vintage metadata is incomplete.");
  }
}

function indexAuditRows(rows) {
  const byState = new Map();
  for (const [index, row] of rows.entries()) {
    const key = normalizeState(row?.state);
    if (!key || byState.has(key)) throw new Error("Spatial audit has a missing or duplicate State row at index " + index + ".");
    const fields = ["grid3_area_km2", "ocha_area_km2", "intersection_km2", "iou",
      "grid3_covered_pct", "ocha_covered_pct", "symdiff_km2"];
    for (const field of fields) {
      if (!finite(row[field]) || row[field] < 0) throw new Error("Spatial audit State " + row.state + " has invalid " + field + ".");
    }
    if (row.iou > 1 || row.grid3_area_km2 <= 0 || row.ocha_area_km2 <= 0 ||
        row.grid3_covered_pct > 100 || row.ocha_covered_pct > 100 ||
        row.intersection_km2 > Math.min(row.grid3_area_km2, row.ocha_area_km2) + 1e-6) {
      throw new Error("Spatial audit State " + row.state + " has inconsistent area or overlap metrics.");
    }
    const union = row.grid3_area_km2 + row.ocha_area_km2 - row.intersection_km2;
    const expected = [
      row.intersection_km2 / union,
      row.grid3_area_km2 + row.ocha_area_km2 - 2 * row.intersection_km2,
      row.intersection_km2 / row.grid3_area_km2 * 100,
      row.intersection_km2 / row.ocha_area_km2 * 100,
    ];
    const actual = [row.iou, row.symdiff_km2, row.grid3_covered_pct, row.ocha_covered_pct];
    if (Math.abs(expected[0] - actual[0]) > 1e-6 || Math.abs(expected[1] - actual[1]) > 1e-4 ||
        Math.abs(expected[2] - actual[2]) > 1e-4 || Math.abs(expected[3] - actual[3]) > 1e-4) {
      throw new Error("Spatial audit State " + row.state + " has internally inconsistent derived metrics.");
    }
    byState.set(key, row);
  }
  return byState;
}

function validateRegister(register, expectedInventory) {
  if (register?.reportType !== "NIGERIA_CROSSWALK_ADJUDICATION_REGISTER" ||
      register?.schemaVersion !== 1 || !Array.isArray(register.entries)) {
    throw new Error("A version 1 Nigeria crosswalk adjudication register is required.");
  }
  const safety = register.safety ?? {};
  for (const field of ["databaseMutationPerformed", "canonicalRecordsModified", "serviceZonesModified",
    "mappingsPersisted", "mappingsApproved", "identityVerified", "approvalGranted"]) {
    if (safety[field] !== false) throw new Error("State spatial review requires a read-only, unapproved adjudication register.");
  }
  const states = register.entries.filter(entry => entry?.level === "STATE");
  if (states.length !== 37) throw new Error("Expected 37 State decisions; received " + states.length + ".");
  if (states.some(entry => entry.decision?.status !== "PENDING" ||
      entry.decision?.reviewerUserId || entry.decision?.reviewedAt)) {
    throw new Error("State spatial review dossier requires all State decisions to remain pending and unreviewed.");
  }
  const validation = validateNigeriaCrosswalkDecisionRegister(register, expectedInventory);
  if (validation.outcome !== "REGISTER_STRUCTURE_VALID") {
    throw new Error("Adjudication register failed validation: " + validation.findings.map(item => item.code).join(", "));
  }
  if (validation.counts.approved !== 0 || validation.counts.pending !== register.entries.length) {
    throw new Error("Spatial review dossier requires every decision to remain pending.");
  }
  const seen = { grid3: new Set(), ocha: new Set(), canonical: new Set() };
  for (const entry of states) {
    const a = entry.source ?? {};
    const b = entry.corroboratingSource ?? {};
    const c = entry.canonical ?? {};
    if (a.datasetKey !== GRID3_KEY || b.datasetKey !== OCHA_KEY ||
        !nonBlank(a.featureId) || !nonBlank(a.code) || !nonBlank(a.name) ||
        !nonBlank(b.featureId) || !nonBlank(b.code) || !nonBlank(b.name) ||
        !nonBlank(c.stateId) || !nonBlank(c.stateName)) {
      throw new Error("State source or canonical identity is incomplete.");
    }
    if (normalizeState(a.name) !== normalizeState(b.name) || normalizeState(a.name) !== normalizeState(c.stateName)) {
      throw new Error("State source/canonical labels are inconsistent for " + a.name + ".");
    }
    for (const [set, value] of [[seen.grid3, a.featureId], [seen.ocha, b.featureId], [seen.canonical, c.stateId]]) {
      if (set.has(value)) throw new Error("State register contains duplicate source features or canonical targets.");
      set.add(value);
    }
    if (entry.researchNotes?.stateEvidencePackage?.version !== 1 ||
        entry.researchNotes?.stateEvidencePackage?.approvalGranted !== false ||
        !Array.isArray(entry.evidence) || entry.evidence.length < 5) {
      throw new Error("State " + a.name + " is missing its pending State evidence package.");
    }
  }
  return states;
}

function makeItem(entry, row) {
  const iou = row.iou;
  const status = iou >= 0.9 ? "CONSISTENT" : "MATERIAL_DIVERGENCE";
  if (entry.spatialAssessment?.status !== status || !finite(entry.spatialAssessment?.overlapRatio) ||
      Math.abs(entry.spatialAssessment.overlapRatio - iou) > 1e-9) {
    throw new Error("State " + entry.source.name + " register spatial assessment does not match the pinned audit.");
  }
  const evidence = entry.evidence ?? [];
  const identityCount = evidence.filter(item => item?.supports?.includes("IDENTITY")).length;
  const geometryCount = evidence.filter(item => item?.supports?.includes("GEOMETRY")).length;
  const grid3Area = row.grid3_area_km2;
  const ochaArea = row.ocha_area_km2;
  const intersection = row.intersection_km2;
  return {
    reviewId: "STATE:" + entry.source.featureId + ":" + entry.corroboratingSource.featureId,
    state: entry.canonical.stateName,
    decisionStatus: entry.decision.status,
    classification: entry.classification,
    source: {
      grid3: { datasetKey: entry.source.datasetKey, featureId: entry.source.featureId, code: entry.source.code, name: entry.source.name },
      ocha: { datasetKey: entry.corroboratingSource.datasetKey, featureId: entry.corroboratingSource.featureId, code: entry.corroboratingSource.code, name: entry.corroboratingSource.name },
      canonicalCandidate: { stateId: entry.canonical.stateId, stateName: entry.canonical.stateName, stateCode: entry.canonical.stateCode ?? null },
    },
    spatial: {
      metric: "INTERSECTION_OVER_UNION",
      iou,
      grid3CoveredByOchaPct: row.grid3_covered_pct,
      ochaCoveredByGrid3Pct: row.ocha_covered_pct,
      symmetricDifferenceKm2: row.symdiff_km2,
      grid3AreaKm2: grid3Area,
      ochaAreaKm2: ochaArea,
      intersectionKm2: intersection,
      grid3OutsideOchaKm2: Math.max(0, grid3Area - intersection),
      ochaOutsideGrid3Km2: Math.max(0, ochaArea - intersection),
      ochaAreaDifferenceFromGrid3Pct: (ochaArea - grid3Area) / grid3Area * 100,
      assessmentStatus: status,
    },
    evidenceAssessment: {
      attachedEvidenceItems: evidence.length,
      identityEvidenceItems: identityCount,
      geometryEvidenceItems: geometryCount,
      geometryEvidenceAttached: geometryCount > 0,
      note: "The attached State package supports administrative identity and source provenance. It does not certify polygon geometry.",
    },
    reviewPriority: null,
    reviewStatus: "PENDING_HUMAN_SPATIAL_REVIEW",
    reviewRequirements: [
      "Inspect the captured GRID3 and OCHA State geometries together; do not rely on IoU alone.",
      "Identify where the symmetric difference occurs and whether it is localized or systematic.",
      "Compare source vintage, boundary validity, generalization and lineage before attributing the difference to an administrative change.",
      "Obtain authoritative administrative or survey evidence before asserting a legal boundary correction.",
      "Record reviewer identity, review timestamp, source references and a reasoned disposition; leave pending if evidence is insufficient.",
    ],
    decisionGuardrails: {
      identityEvidenceIsNotGeometryEvidence: true,
      spatialMetricsAreDiagnosticOnly: true,
      noApprovalRecommendation: true,
      noCanonicalMutation: true,
    },
  };
}

export function buildNigeriaStateSpatialReviewDossier(register, audit, {
  auditSha256,
  expectedAuditSha256 = NIGERIA_STATE_SPATIAL_REVIEW_EXPECTED.auditSha256,
  expectedInventory = EXPECTED_INVENTORY,
} = {}) {
  validateAudit(audit, auditSha256, expectedAuditSha256);
  const states = validateRegister(register, expectedInventory);
  const rows = indexAuditRows(audit.stateComparison.rows);
  const items = states.map(entry => {
    const row = rows.get(normalizeState(entry.source.name));
    if (!row || normalizeState(row.state) !== normalizeState(entry.corroboratingSource.name)) {
      throw new Error("Spatial audit State row is missing or mismatched for " + entry.source.name + ".");
    }
    return makeItem(entry, row);
  });
  if (items.length !== rows.size) throw new Error("State register and spatial audit are not a one-to-one 37-State match.");
  items.sort((a, b) => a.spatial.iou - b.spatial.iou ||
    b.spatial.symmetricDifferenceKm2 - a.spatial.symmetricDifferenceKm2 ||
    a.state.localeCompare(b.state, "en"));
  items.forEach((item, index) => { item.reviewPriority = index + 1; });
  const grid3 = audit.sources.grid3;
  const ocha = audit.sources.ocha;
  return {
    reportType: "NIGERIA_STATE_SPATIAL_REVIEW_DOSSIER",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    outcome: "PENDING_HUMAN_SPATIAL_REVIEW",
    audit: {
      reportType: audit.reportType,
      generatedAt: audit.generatedAt,
      sha256: auditSha256,
      inputCrs: audit.method.inputCrs,
      analysisCrs: audit.method.analysisCrs,
      areaMethod: audit.method.areaMethod,
      matchedStatePairs: audit.stateComparison.matchedPairs,
      weightedIou: audit.stateComparison.weightedIoU,
      medianIou: audit.stateComparison.medianIoU,
      sumSymmetricDifferenceKm2: audit.stateComparison.sumSymmetricDifferenceKm2,
    },
    sourceSnapshots: {
      grid3: {
        dataset: grid3.dataset, retrievedAt: grid3.retrievedAt,
        stateManifestSha256: grid3.stateManifestSha256, lgaManifestSha256: grid3.lgaManifestSha256,
        stateRawSha256: grid3.stateRawSha256, lgaRawSha256: grid3.lgaRawSha256,
        stateDataLastEditUtc: grid3.stateDataLastEditUtc, lgaDataLastEditUtc: grid3.lgaDataLastEditUtc,
      },
      ocha: {
        dataset: ocha.dataset, retrievedAt: ocha.retrievedAt, sourceLayerVersion: ocha.sourceLayerVersion,
        sourceBoundaryValidityDate: ocha.sourceBoundaryValidityDate, sourceReviewDate: ocha.sourceReviewDate,
        stateRawSha256: ocha.stateRawSha256, lgaRawSha256: ocha.lgaRawSha256, sourceAttribution: ocha.sourceAttribution,
      },
    },
    counts: {
      states: items.length,
      pending: items.filter(item => item.decisionStatus === "PENDING").length,
      below95PercentIou: items.filter(item => item.spatial.iou < 0.95).length,
      identityEvidenceItems: items.reduce((sum, item) => sum + item.evidenceAssessment.identityEvidenceItems, 0),
      geometryEvidenceItems: items.reduce((sum, item) => sum + item.evidenceAssessment.geometryEvidenceItems, 0),
      geometryEvidenceAttached: items.filter(item => item.evidenceAssessment.geometryEvidenceAttached).length,
      initialReviewBatch: Math.min(5, items.length),
    },
    reviewOrder: items.map(item => item.reviewId),
    initialReviewBatch: items.slice(0, 5).map(item => item.reviewId),
    limitations: [
      "This dossier is a diagnostic review aid, not a legal boundary certification.",
      "GRID3 and OCHA source geometry differences do not establish which source is correct.",
      "The attached State evidence package supports administrative identity and provenance, not exact polygon geometry.",
      "GRID3 State and LGA source data have different last-edit dates; OCHA COD-AB boundary validity is 2019-04-17 and its source review date is 2025-10-30.",
      "OCHA source attribution overlaps with eHealth Africa/OSGOF; the GIS sources are not assumed to have wholly independent lineage.",
      "No decision status, canonical geography record, ServiceZone, or mapping is changed or approved by this dossier.",
    ],
    safety: {
      databaseReadOnly: true, databaseMutationPerformed: false, registerDecisionMutationPerformed: false,
      canonicalRecordsModified: false, serviceZonesModified: false, mappingsPersisted: false,
      mappingsApproved: false, identityVerified: false, approvalGranted: false,
    },
    items,
  };
}

export function renderNigeriaStateSpatialReviewDossierMarkdown(report) {
  const lines = [
    "# Nigeria State crosswalk spatial review dossier", "",
    "- Generated: " + report.generatedAt,
    "- Outcome: " + report.outcome,
    "- Pinned spatial audit SHA-256: " + report.audit.sha256,
    "- GRID3 State data last edited: " + report.sourceSnapshots.grid3.stateDataLastEditUtc,
    "- OCHA boundary validity: " + report.sourceSnapshots.ocha.sourceBoundaryValidityDate,
    "- State pairs: " + report.counts.states + "; pending: " + report.counts.pending,
    "- Evidence attached: " + report.counts.identityEvidenceItems + " identity items; " + report.counts.geometryEvidenceItems + " geometry items",
    "", "## Review queue", "",
    "| Priority | State | IoU | GRID3 covered by OCHA | OCHA covered by GRID3 | Symmetric difference (km²) | Status |",
    "|---:|---|---:|---:|---:|---:|---|",
    ...report.items.map(item => "| " + item.reviewPriority + " | " + item.state + " | " +
      (item.spatial.iou * 100).toFixed(2) + "% | " + item.spatial.grid3CoveredByOchaPct.toFixed(2) +
      "% | " + item.spatial.ochaCoveredByGrid3Pct.toFixed(2) + "% | " +
      item.spatial.symmetricDifferenceKm2.toFixed(2) + " | " + item.reviewStatus + " |"),
    "", "## Initial review batch", "",
    ...report.items.slice(0, 5).map(item => "- " + item.state + " — IoU " +
      (item.spatial.iou * 100).toFixed(2) + "%; symmetric difference " +
      item.spatial.symmetricDifferenceKm2.toFixed(2) + " km²; GRID3 feature " +
      item.source.grid3.featureId + "; OCHA feature " + item.source.ocha.featureId + "."),
    "", "## Mandatory review questions", "",
    "1. Where exactly do the two captured polygons differ?",
    "2. Are differences localized, systematic, or consistent with cartographic generalization?",
    "3. Can the difference be explained by source vintage or a documented administrative change?",
    "4. Is there authoritative administrative/survey evidence for any proposed boundary disposition?",
    "5. What is the reviewer's reasoned decision, and what evidence supports it?",
    "", "## Limitations and safety", "",
    ...report.limitations.map(item => "- " + item),
    "", "No State decision is made by this report. Keep all decisions pending until an authorized human reviewer records a supported disposition.", "",
  ];
  return lines.join("\n") + "\n";
}
