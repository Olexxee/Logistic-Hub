import test from "node:test";
import assert from "node:assert/strict";
import { buildNigeriaBoundaryIdentityMappingReport } from "../src/modules/geography/nigeria-boundary-identity-mapping.js";
import { NIGERIA_CANONICAL_SNAPSHOT_DIGEST } from "../src/modules/geography/nigeria-canonical-snapshot-contract.js";

const dataset = { id: "dataset-1", sourceKey: "GRID3", sourceVersion: "snapshot-1" };
const geometry = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
const stateFeature = { id: "sf-1", datasetId: dataset.id, level: "STATE", sourceFeatureId: "state-src-1", sourceCode: "SRC-STATE-1", sourceName: "Source State", geometry, geometrySha256: "a".repeat(64), validationStatus: "STRUCTURE_VALIDATED" };
const lgaFeature = { id: "lf-1", datasetId: dataset.id, level: "LGA", sourceFeatureId: "lga-src-1", sourceCode: "SRC-LGA-1", parentSourceCode: "SRC-STATE-1", parentSourceName: "Source State", geometry, geometrySha256: "b".repeat(64), validationStatus: "STRUCTURE_VALIDATED" };
const state = { id: "state-1", code: "NG-XX", name: "Canonical State" };
const lga = { id: "lga-1", stateId: state.id, code: "NG001001", name: "Canonical LGA" };
const reviewed = { reviewStatus: "APPROVED", mappingMethod: "AUTHORITATIVE_CROSSWALK", evidence: { reference: "official-crosswalk.pdf", canonicalSnapshot: { key: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06", digest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST } }, reviewedByUserId: "reviewer-1", reviewedAt: new Date("2026-11-21T00:00:00Z"), canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" };
const stateMapping = { id: "sm-1", datasetId: dataset.id, featureId: stateFeature.id, stateId: state.id, ...reviewed };
const lgaMapping = { id: "lm-1", datasetId: dataset.id, featureId: lgaFeature.id, stateId: state.id, lgaId: lga.id, ...reviewed };
const build = (overrides = {}) => buildNigeriaBoundaryIdentityMappingReport({
  dataset, features: [stateFeature, lgaFeature], stateMappings: [stateMapping], lgaMappings: [lgaMapping],
  canonicalStates: [state], canonicalLgas: [lga], expected: { states: 1, lgas: 1 },
  expectedCanonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06", ...overrides,
});

test("approves a complete explicit mapping with consistent GRID3 and canonical parentage", () => {
  const report = build();
  assert.equal(report.outcome, "VERIFIED");
  assert.equal(report.counts.approvedStateMappings, 1);
  assert.equal(report.counts.approvedLgaMappings, 1);
  assert.equal(report.scope.databaseMutationPerformed, false);
});

test("fails closed when a source feature has no mapping", () => {
  const report = build({ stateMappings: [] });
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.findings.some((finding) => finding.code === "STATE_MAPPING_MISSING"));
});

test("rejects duplicate source-feature and canonical mappings", () => {
  const report = build({ stateMappings: [stateMapping, { ...stateMapping, id: "sm-2" }] });
  assert.ok(report.findings.some((finding) => finding.code === "DUPLICATE_STATE_FEATURE_MAPPING"));
  assert.ok(report.findings.some((finding) => finding.code === "CANONICAL_STATE_MAPPED_MORE_THAN_ONCE"));
});

test("rejects mappings to the wrong feature level", () => {
  const report = build({ stateMappings: [{ ...stateMapping, featureId: lgaFeature.id }] });
  assert.ok(report.findings.some((finding) => finding.code === "STATE_MAPPING_FEATURE_INVALID"));
});

test("rejects a canonical LGA whose parent differs from the mapped State", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, stateId: "state-other" }] });
  assert.ok(report.findings.some((finding) => finding.code === "CANONICAL_LGA_PARENT_STATE_MISMATCH"));
});

test("rejects an LGA mapping inconsistent with its GRID3 parent State mapping", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, stateId: "state-other" }], canonicalLgas: [{ ...lga, stateId: "state-other" }] });
  assert.ok(report.findings.some((finding) => finding.code === "LGA_CANONICAL_PARENT_STATE_MISMATCH"));
});

test("rejected and pending mappings are not usable", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, reviewStatus: "REJECTED" }] });
  assert.equal(report.outcome, "REVIEW_REQUIRED");
  assert.ok(report.findings.some((finding) => finding.code === "LGA_MAPPING_NOT_APPROVED"));
});

test("rejects canonical snapshot drift", () => {
  const report = build({ lgaMappings: [{ ...lgaMapping, canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2027.01" }] });
  assert.ok(report.findings.some((finding) => finding.code === "LGA_MAPPING_CANONICAL_SNAPSHOT_MISMATCH"));
});

test("does not infer a GRID3 parent State from names or ambiguous source codes", () => {
  const duplicateParent = { ...stateFeature, id: "sf-2" };
  const report = build({ features: [stateFeature, duplicateParent, lgaFeature] });
  assert.ok(report.findings.some((finding) => finding.code === "LGA_PARENT_STATE_SOURCE_AMBIGUOUS"));
});

function osunFixture({ missingLga = false, duplicateTarget = false, wrongParent = false, staleDigest = false } = {}) {
  const osun = { id: "osun-state", code: "NG-OS", name: "Osun" };
  const geometry = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
  const stateSource = { id: "osun-source-state", datasetId: dataset.id, level: "STATE", sourceFeatureId: "grid3-osun", sourceCode: "OS", sourceName: "Osun", geometry, geometrySha256: "a".repeat(64), validationStatus: "STRUCTURE_VALIDATED" };
  const osunLgas = Array.from({ length: 30 }, (_, index) => ({
    id: `osun-source-lga-${index + 1}`, datasetId: dataset.id, level: "LGA",
    sourceFeatureId: `grid3-osun-lga-${index + 1}`, sourceCode: `SRC-${index + 1}`, sourceName: `Osun LGA ${index + 1}`, parentSourceCode: "OS", parentSourceName: "Osun", geometry, geometrySha256: "b".repeat(64), validationStatus: "STRUCTURE_VALIDATED",
  }));
  const canonicalLgas = Array.from({ length: 30 }, (_, index) => ({
    id: `canonical-osun-lga-${index + 1}`, stateId: wrongParent && index === 0 ? "other-state" : osun.id,
    code: `NGOS-${index + 1}`, name: `Osun LGA ${index + 1}`,
  }));
  const snapshotEvidence = { canonicalSnapshot: {
    key: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    digest: staleDigest ? "0".repeat(64) : NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
  } };
  const stateMap = { id: "osun-state-map", datasetId: dataset.id, featureId: stateSource.id, stateId: osun.id, reviewStatus: "APPROVED", mappingMethod: "AUTHORITATIVE", evidence: snapshotEvidence,
    reviewedByUserId: "reviewer", reviewedAt: new Date() ,
    canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06" };
  const lgaMaps = osunLgas.slice(0, missingLga ? 29 : 30).map((feature, index) => ({
    id: `osun-lga-map-${index + 1}`, datasetId: dataset.id, featureId: feature.id,
    stateId: osun.id, lgaId: duplicateTarget && index === 1 ? canonicalLgas[0].id : canonicalLgas[index].id,
    reviewStatus: "APPROVED", mappingMethod: "AUTHORITATIVE", evidence: snapshotEvidence,
    reviewedByUserId: "reviewer", reviewedAt: new Date(),
    canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
  }));
  return {
    dataset, features: [stateSource, ...osunLgas], stateMappings: [stateMap], lgaMappings: lgaMaps,
    canonicalStates: [osun], canonicalLgas,
    expectedCanonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    expectedCanonicalSnapshotDigest: staleDigest ? "0".repeat(64) : NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
    stateCode: "NG-OS",
  };
}

test("does not report the national dataset verified from approved mappings while attestation is pending", () => {
  const states = Array.from({ length: 37 }, (_, index) => ({
    id: `state-${index + 1}`, datasetId: dataset.id, level: "STATE",
    sourceFeatureId: `state-source-${index + 1}`, sourceCode: `STATE-${index + 1}`,
    sourceName: `State ${index + 1}`, geometrySha256: "a".repeat(64),
    validationStatus: "STRUCTURE_VALIDATED",
  }));
  const lgas = Array.from({ length: 774 }, (_, index) => ({
    id: `lga-${index + 1}`, datasetId: dataset.id, level: "LGA",
    sourceFeatureId: `lga-source-${index + 1}`, sourceCode: `LGA-${index + 1}`,
    sourceName: `LGA ${index + 1}`, parentSourceCode: states[index % states.length].sourceCode,
    geometrySha256: "b".repeat(64), validationStatus: "STRUCTURE_VALIDATED",
  }));
  const report = buildNigeriaBoundaryIdentityMappingReport({
    dataset: {
      ...dataset, verificationStatus: "PENDING", verifiedAt: null,
      verifiedByUserId: null, verificationReportSha256: null,
      verificationCanonicalSnapshotDigest: null,
    },
    features: [...states, ...lgas],
    stateMappings: states.map((feature, index) => ({
      id: `state-map-${index + 1}`, datasetId: dataset.id, featureId: feature.id,
      stateId: `canonical-state-${index + 1}`, reviewStatus: "APPROVED",
    })),
    lgaMappings: lgas.map((feature, index) => ({
      id: `lga-map-${index + 1}`, datasetId: dataset.id, featureId: feature.id,
      stateId: `canonical-state-${(index % states.length) + 1}`,
      lgaId: `canonical-lga-${index + 1}`, reviewStatus: "APPROVED",
    })),
    expectedCanonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
  });
  assert.equal(report.nationalDatasetOutcome, "NATIONAL_DATASET_REVIEW_REQUIRED");
});

test("Osun-only verification never attests the national dataset even when national counts and attestation fields exist", () => {
  const polygon = { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
  const canonicalStates = Array.from({ length: 37 }, (_, index) => ({
    id: index === 0 ? "osun-state" : `canonical-state-${index + 1}`,
    code: index === 0 ? "NG-OS" : `NG-${String(index + 1).padStart(2, "0")}`,
    name: index === 0 ? "Osun" : `State ${index + 1}`,
    lgas: [],
  }));
  const canonicalLgas = Array.from({ length: 30 }, (_, index) => ({
    id: `osun-canonical-lga-${index + 1}`, stateId: "osun-state",
    code: `NGOS-${index + 1}`, name: `Osun LGA ${index + 1}`,
  }));
  canonicalStates[0].lgas = canonicalLgas;
  const features = canonicalStates.map((state, index) => ({
    id: `state-feature-${index + 1}`, datasetId: dataset.id, level: "STATE",
    sourceFeatureId: `state-source-${index + 1}`, sourceCode: index === 0 ? "OS" : `ST-${index + 1}`,
    sourceName: state.name, geometry: polygon, geometrySha256: "a".repeat(64),
    validationStatus: "STRUCTURE_VALIDATED",
  }));
  const lgaFeatures = Array.from({ length: 774 }, (_, index) => {
    const osun = index < 30;
    const parentIndex = osun ? 0 : ((index - 30) % 36) + 1;
    return {
      id: `lga-feature-${index + 1}`, datasetId: dataset.id, level: "LGA",
      sourceFeatureId: `lga-source-${index + 1}`, sourceCode: `LGA-SRC-${index + 1}`,
      sourceName: osun ? `Osun LGA ${index + 1}` : `Other LGA ${index + 1}`,
      parentSourceCode: parentIndex === 0 ? "OS" : `ST-${parentIndex + 1}`,
      parentSourceName: canonicalStates[parentIndex].name,
      geometry: polygon, geometrySha256: "b".repeat(64), validationStatus: "STRUCTURE_VALIDATED",
    };
  });
  const featuresAll = [...features, ...lgaFeatures];
  const stateMappings = features.map((feature, index) => ({
    id: `state-map-${index + 1}`, datasetId: dataset.id, featureId: feature.id,
    stateId: canonicalStates[index].id, reviewStatus: "APPROVED",
    ...(index === 0 ? {
      canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
      evidence: { canonicalSnapshot: { key: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06", digest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST } },
      mappingMethod: "AUTHORITATIVE", reviewedByUserId: "reviewer", reviewedAt: new Date(),
    } : {}),
  }));
  const lgaMappings = lgaFeatures.map((feature, index) => ({
    id: `lga-map-${index + 1}`, datasetId: dataset.id, featureId: feature.id,
    stateId: index < 30 ? "osun-state" : `canonical-state-${((index - 30) % 36) + 2}`,
    lgaId: index < 30 ? canonicalLgas[index].id : `other-canonical-lga-${index + 1}`,
    reviewStatus: "APPROVED",
    ...(index < 30 ? {
      canonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
      evidence: { canonicalSnapshot: { key: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06", digest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST } },
      mappingMethod: "AUTHORITATIVE", reviewedByUserId: "reviewer", reviewedAt: new Date(),
    } : {}),
  }));
  const report = buildNigeriaBoundaryIdentityMappingReport({
    dataset: {
      ...dataset, verificationStatus: "VERIFIED", verifiedAt: new Date(),
      verifiedByUserId: "admin", verificationReportSha256: "c".repeat(64),
      verificationCanonicalSnapshotDigest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
    },
    features: featuresAll, stateMappings, lgaMappings, canonicalStates, canonicalLgas,
    expectedCanonicalSnapshotKey: "NIGERIA_ADMINISTRATIVE_DIVISIONS:2026.06",
    expectedCanonicalSnapshotDigest: NIGERIA_CANONICAL_SNAPSHOT_DIGEST,
    stateCode: "NG-OS",
  });
  assert.equal(report.outcome, "OSUN_SCOPE_VERIFIED");
  assert.equal(report.nationalDatasetOutcome, "NATIONAL_DATASET_REVIEW_REQUIRED");
});

test("verifies Osun independently while leaving the national dataset pending", () => {
  const report = buildNigeriaBoundaryIdentityMappingReport(osunFixture());
  assert.equal(report.outcome, "OSUN_SCOPE_VERIFIED");
  assert.equal(report.nationalDatasetOutcome, "NATIONAL_DATASET_REVIEW_REQUIRED");
  assert.equal(report.geometryIssues.length, 0);
  assert.equal(report.counts.stateFeatures, 1);
  assert.equal(report.counts.lgaFeatures, 30);
});

test("Osun scoped verification rejects a missing LGA", () => {
  const report = buildNigeriaBoundaryIdentityMappingReport(osunFixture({ missingLga: true }));
  assert.equal(report.outcome, "OSUN_REVIEW_REQUIRED");
  assert.ok(report.findings.some(finding => finding.code === "LGA_MAPPING_MISSING"));
});

test("Osun scoped verification rejects duplicate canonical targets", () => {
  const report = buildNigeriaBoundaryIdentityMappingReport(osunFixture({ duplicateTarget: true }));
  assert.equal(report.outcome, "OSUN_REVIEW_REQUIRED");
  assert.ok(report.findings.some(finding => finding.code === "CANONICAL_LGA_MAPPED_MORE_THAN_ONCE"));
});

test("Osun scoped verification rejects an LGA mapped outside Osun", () => {
  const report = buildNigeriaBoundaryIdentityMappingReport(osunFixture({ wrongParent: true }));
  assert.equal(report.outcome, "OSUN_REVIEW_REQUIRED");
  assert.ok(report.findings.some(finding => finding.code === "CANONICAL_LGA_PARENT_STATE_MISMATCH"));
});

test("Osun scoped verification rejects stale snapshot digest evidence", () => {
  const report = buildNigeriaBoundaryIdentityMappingReport(osunFixture({ staleDigest: true }));
  assert.equal(report.outcome, "OSUN_REVIEW_REQUIRED");
  assert.ok(report.findings.some(finding => finding.code === "CANONICAL_SNAPSHOT_DIGEST_MISMATCH"));
});
